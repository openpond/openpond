import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

declare const __OPENPOND_PACKAGED_AGENT_SDK__: boolean;

// CLI entries live directly in dist or dist/chunks. Never search the
// working directory or use a separately installed SDK for this runner.
export function packagedAgentSdkRoot(): string | null {
  if (typeof __OPENPOND_PACKAGED_AGENT_SDK__ === "undefined" || !__OPENPOND_PACKAGED_AGENT_SDK__) {
    return null;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dist = path.basename(here) === "chunks" ? path.dirname(here) : here;
  const root = path.join(dist, "agent-sdk");
  if (!existsSync(path.join(root, "package.json")) ||
      !existsSync(path.join(root, "dist", "cli.js")) ||
      !existsSync(path.join(root, "dist", "primitives", "index.js"))) {
    throw new Error("The packaged OpenPond Agent SDK is incomplete. Reinstall the CLI.");
  }
  return root;
}

export function resolveLocalAgentSdkCommand(cwd: string): {
  command: string;
  args: string[];
} {
  const packaged = packagedAgentSdkRoot();
  if (packaged) return { command: process.execPath, args: [path.join(packaged, "dist", "cli.js")] };
  const packageDistCli = path.join(
    cwd,
    "node_modules",
    "openpond-agent-sdk",
    "dist",
    "cli.js"
  );
  if (existsSync(packageDistCli)) return { command: process.execPath, args: [packageDistCli] };
  const localBin = path.join(cwd, "node_modules", ".bin", "openpond-agent");
  if (existsSync(localBin)) return { command: localBin, args: [] };
  const packageCli = path.join(
    cwd,
    "node_modules",
    "openpond-agent-sdk",
    "src",
    "cli.ts"
  );
  if (existsSync(packageCli)) {
    return nodeTypescriptCommand(path.dirname(path.dirname(packageCli)), packageCli);
  }
  const packageDependencyCli = resolveAgentSdkDependencyCli(cwd);
  if (packageDependencyCli) return packageDependencyCli;
  return { command: "openpond-agent", args: [] };
}

function resolveAgentSdkDependencyCli(cwd: string): {
  command: string;
  args: string[];
} | null {
  const packageJsonPath = path.join(cwd, "package.json");
  if (!existsSync(packageJsonPath)) return null;
  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const versionSpec =
      packageJson.dependencies?.["openpond-agent-sdk"] ??
      packageJson.devDependencies?.["openpond-agent-sdk"] ??
      packageJson.peerDependencies?.["openpond-agent-sdk"];
    if (!versionSpec?.startsWith("file:")) return null;
    const packageRoot = path.resolve(cwd, versionSpec.slice("file:".length));
    const sourceCli = path.join(packageRoot, "src", "cli.ts");
    if (existsSync(sourceCli)) return nodeTypescriptCommand(packageRoot, sourceCli);
    const distCli = path.join(packageRoot, "dist", "cli.js");
    if (existsSync(distCli)) return { command: process.execPath, args: [distCli] };
  } catch {
    return null;
  }
  return null;
}

function nodeTypescriptCommand(packageRoot: string, sourceCli: string): {
  command: string;
  args: string[];
} {
  const tsxCli = createRequire(path.join(packageRoot, "package.json")).resolve("tsx/cli");
  return { command: process.execPath, args: [tsxCli, sourceCli] };
}
