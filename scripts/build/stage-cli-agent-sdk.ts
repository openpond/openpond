import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

// The installed CLI and its local companion need the same runner. Collect
// public SDK entry points only. The SDK build cleans dist before compiling.
export async function stageCliAgentSdk(source: string, cli: string): Promise<string[]> {
  const target = path.join(cli, "dist", "agent-sdk");
  // CLI-only release builds do not run the separate Desktop SDK stage.
  await promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/build.ts"], { cwd: source });
  const manifest = JSON.parse(await readFile(path.join(source, "package.json"), "utf8"));
  const host = JSON.parse(await readFile(path.join(cli, "package.json"), "utf8"));
  for (const name of ["tsx", "esbuild"]) {
    if (!manifest.dependencies[name] || manifest.dependencies[name] !== host.dependencies[name]) {
      throw new Error("CLI and Agent SDK require the same " + name + " version.");
    }
  }
  const { name, version, type, license, main, types, exports, bin, dependencies, engines } = manifest;
  if (name !== "openpond-agent-sdk" || bin?.["openpond-agent"] !== "dist/cli.js") {
    throw new Error("Unexpected Agent SDK package.");
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, "package.json"), JSON.stringify({
    name, version, private: true, type, license, main, types, exports, bin, dependencies, engines,
  }, null, 2) + "\n");

  const files = new Set(["LICENSE"]);
  for (const entry of Object.values(exports) as Array<string | { import: string }>) {
    if (entry === "./package.json") continue;
    if (typeof entry !== "object" || !/^\.\/dist\/(?:[\w-]+\/)*[\w-]+\.js$/.test(entry.import)) {
      throw new Error("Unexpected Agent SDK export.");
    }
    files.add(entry.import.slice(2));
  }
  for (const file of await readdir(path.join(source, "dist"), { recursive: true })) {
    if (file.endsWith(".d.ts")) files.add("dist/" + file.split(path.sep).join("/"));
  }
  if (!files.has(bin["openpond-agent"]) || !files.has("dist/primitives/index.js")) {
    throw new Error("Incomplete Agent SDK runtime.");
  }
  for (const template of ["blank-agent", "customer-reply-agent", "integration-heavy-agent"]) {
    for (const file of ["agent/agent.ts", "agent/instructions.md", "package.json", "pnpm-workspace.yaml"]) {
      files.add("templates/" + template + "/" + file);
    }
  }
  const outputs = ["dist/agent-sdk/package.json"];
  for (const file of files) {
    // Scaffolds are user project inputs. They never execute from the CLI package.
    const asset = file.endsWith("/agent.ts") ? file + ".template" : file;
    const destination = path.join(target, asset);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(source, file), destination);
    outputs.push("dist/agent-sdk/" + asset);
  }
  return outputs;
}
