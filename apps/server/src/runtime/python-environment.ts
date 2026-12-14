import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  access,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { resolveOpenPondHome } from "@openpond/persistence";
import type { PythonEnvironment, PythonEnvironmentRequest } from "@openpond/contracts";
import { executableSearchPath } from "./executable-search-path-bun-compat.js";

const execute = promisify(execFile);
const windows = process.platform === "win32";
const bin = windows ? "Scripts" : "bin";
const python = windows ? "python.exe" : "python";
const search = executableSearchPath();
const directories = search.split(path.delimiter).filter((dir) => path.isAbsolute(dir));

async function executable(file: string) {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function preference(root: string, home: string) {
  const key = createHash("sha256")
    .update(await realpath(root))
    .digest("hex");
  return path.join(home, "python", key + ".json");
}

export async function selectedPython(
  root: string,
  home = resolveOpenPondHome(),
): Promise<string | undefined> {
  try {
    const selected = JSON.parse(await readFile(await preference(root, home), "utf8"));
    return typeof selected === "string" && path.isAbsolute(selected) ? selected : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

export async function projectFile(cwd: string, relative: string) {
  if (
    path.isAbsolute(relative) ||
    relative.split(/[\\/]/).some((part) => !part || part === ".." || part === ".")
  )
    throw new Error("Choose a file inside this project.");
  const root = await realpath(cwd);
  const target = await realpath(path.join(root, relative));
  const local = path.relative(root, target);
  if (path.isAbsolute(local) || local === ".." || local.startsWith(".." + path.sep))
    throw new Error("The file points outside this project.");
  return path.join(cwd, relative);
}

export function pythonProcessEnv(interpreter: string) {
  const directory = path.dirname(interpreter);
  return { PATH: path.isAbsolute(interpreter) ? directory + path.delimiter + search : search };
}

export async function pythonEnvironment(
  request: PythonEnvironmentRequest,
  home: string,
  signal: AbortSignal,
): Promise<PythonEnvironment> {
  const { cwd, action, packages: specs } = request;
  if (!path.isAbsolute(cwd)) throw new Error("Select a local project first.");
  const root = await realpath(cwd);
  let selected = await selectedPython(root, home);
  const candidates = [
    ...[".venv", "venv", "env"].map((v) => path.join(root, v, bin, python)),
    ...(process.env.VIRTUAL_ENV ? [path.join(process.env.VIRTUAL_ENV, bin, python)] : []),
    ...(process.env.CONDA_PREFIX
      ? [path.join(process.env.CONDA_PREFIX, windows ? "" : bin, python)]
      : []),
    ...directories.flatMap((dir) =>
      (windows ? [python] : ["python3", python]).map((name) => path.join(dir, name)),
    ),
  ];
  const run = async (command: string, args: string[]) => {
    try {
      const result = await execute(command, args, {
        cwd: root,
        signal,
        timeout: 180000,
        maxBuffer: 2_000_000,
        env: { ...process.env, PATH: search, UV_NO_PROGRESS: "1", UV_NO_CONFIG: "1" },
        windowsHide: true,
      });
      return result.stdout.trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw new Error("Cannot find " + command + ". Check the installation and executable path.");
      throw new Error((error as Error).message.slice(-1500));
    }
  };
  let packages: PythonEnvironment["packages"];
  let message: string | undefined;
  if (action === "select" || action === "create") {
    let target = request.interpreter;
    if (action === "create") {
      const venv = path.join(root, ".venv");
      // Reserve the directory exclusively. Never let uv replace an existing environment.
      try {
        await mkdir(venv);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST")
          throw new Error("This project already has a .venv. Select it from the interpreter menu.");
        throw error;
      }
      try {
        await run("uv", [
          "venv",
          "--allow-existing",
          ...(target ? ["--python", target] : []),
          venv,
        ]);
      } catch (error) {
        await rmdir(venv).catch(() => {});
        throw error;
      }
      target = path.join(venv, bin, python);
    }
    if (!target || target.startsWith("-")) throw new Error("Choose a Python executable.");
    if (target.includes("/") || target.includes("\\")) target = path.resolve(root, target);
    const reported = await run(target, [
      "-I",
      "-c",
      "import sys; assert sys.version_info.major == 3; print(sys.executable)",
    ]);
    if (!path.isAbsolute(reported) || !(await executable(reported)))
      throw new Error("Expected a Python 3 executable.");
    selected = reported;
    const file = await preference(root, home);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + "." + randomUUID();
    await writeFile(tmp, JSON.stringify(selected), { mode: 0o600 });
    await rename(tmp, file);
    message = "Using " + selected;
  } else if (action !== "discover") {
    if (!selected || request.interpreter !== selected)
      throw new Error("Select the project interpreter before managing packages.");
    const args = ["--python", selected];
    if (action !== "list") {
      const cfg = path.join(path.dirname(path.dirname(selected)), "pyvenv.cfg");
      if (
        !(await lstat(cfg).then(
          (s) => s.isFile(),
          () => false,
        ))
      )
        throw new Error("Create or select a virtual environment before changing packages.");
      if (action === "requirements")
        await run("uv", [
          "pip",
          "install",
          ...args,
          "-r",
          await projectFile(root, "requirements.txt"),
        ]);
      else {
        if (!specs?.length) throw new Error("Enter a package name.");
        await run("uv", ["pip", action, ...args, ...specs]);
      }
      message = "Packages updated. Restart any running Python sessions to reload imports.";
    }
    packages = JSON.parse(await run("uv", ["pip", "list", ...args, "--format", "json"]));
  }
  const choices = new Set<string>(selected ? [selected] : []);
  const available = await Promise.all(candidates.map(executable));
  candidates.forEach((candidate, index) => {
    if (available[index]) choices.add(candidate);
  });
  return { selected, choices: [...choices], packages, message };
}
