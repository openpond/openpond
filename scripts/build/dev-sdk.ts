import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ensureDevBuild } from "./content-cache.ts";
import { devConfig, emitDevModules, writeDevConfig } from "./dev-runtime.ts";
import { prepareDevServer } from "./dev-server.ts";
import { publishBuild } from "./publish.ts";
import { withBuildLock } from "./build-lock.ts";
export { ensureDevBuild } from "./content-cache.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const cacheFile = (name: string) =>
  path.join(root, "node_modules/.cache", `openpond-dev-runtime-${name}.json`);
// The watched server and renderer use the same workspace emits as the server bundle.
// Follow project references in dependency order, including SDK prebuilds that
// aren't project references because the SDK bundles their source.
async function serverDependencies(): Promise<Map<string, string[]>> {
  const projects = new Map<string, string[]>();
  const visiting = new Set<string>();
  async function visit(config: string): Promise<void> {
    const directory = path.dirname(config);
    const name = path.basename(directory);
    if (projects.has(name)) return;
    if (visiting.has(config)) throw new Error(`Circular dev project reference: ${config}`);
    visiting.add(config);
    const { references = [] } = JSON.parse(await fs.readFile(config, "utf8")) as {
      references?: { path: string }[];
    };
    if (name === "sdk") {
      for (const project of [
        "cloud",
        "actions",
        "harness/tsconfig.build.json",
        "evals/tsconfig.build.json",
        "persistence",
        "connected-apps",
      ]) {
        references.push({ path: `../${project}` });
      }
    }
    const dependencies: string[] = [];
    for (const reference of references) {
      const target = path.resolve(directory, reference.path);
      const file = target.endsWith(".json") ? target : path.join(target, "tsconfig.json");
      await visit(file);
      dependencies.push(path.basename(path.dirname(file)));
    }
    visiting.delete(config);
    if (name !== "server") projects.set(name, dependencies);
  }
  await visit(path.join(root, "apps/server/tsconfig.json"));
  return projects;
}

async function main(): Promise<void> {
  await withBuildLock(path.join(root, "node_modules/.cache/dev-sdk.lock"), async () => {
    const projects = await serverDependencies();
    await writeDevConfig([...projects.keys()].map((name) => path.join(root, "packages", name)));
    for (const [name, dependencies] of projects) {
      const directory = `packages/${name}`;
      const inputs = [
        "package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        "tsconfig.base.json",
        "scripts/build/dev-sdk.ts",
        "scripts/build/dev-runtime.ts",
        "scripts/build/publish.ts",
        devConfig,
        `${directory}/src`,
        `${directory}/scripts`,
      ];
      for (const file of (await fs.readdir(path.join(root, directory))).sort()) {
        if (file === "package.json" || /^tsconfig.*\.json$/.test(file))
          inputs.push(`${directory}/${file}`);
      }
      const project = path.join(root, directory);
      const output = path.join(project, "dist-dev");
      // Only bundles include source from their dependencies.
      const bundled = name === "sdk" || name === "evals" || name === "harness";
      const result = await ensureDevBuild({
        inputs: [
          ...inputs.map((file) => path.resolve(root, file)),
          ...(bundled ? dependencies.map(cacheFile) : []),
        ],
        outputs: [output],
        cacheFile: cacheFile(name),
        async build() {
          if (!bundled) {
            const staging = await fs.mkdtemp(path.join(root, "node_modules/.cache/dev-"));
            try {
              await emitDevModules(project, staging);
              await publishBuild(staging, output);
            } finally {
              await fs.rm(staging, { recursive: true, force: true });
            }
            return;
          }
          await new Promise<void>((resolve, reject) => {
            const child = spawn(process.execPath, ["scripts/build.ts", "--dev-runtime"], {
              cwd: project,
              stdio: "inherit",
            });
            child.once("error", reject);
            child.once("close", (code, signal) =>
              code === 0
                ? resolve()
                : reject(new Error(`${name} build failed (${code ?? signal})`)),
            );
          });
        },
      });
      console.log(`${name}: ${result}`);
    }
    if (!process.argv.includes("--packages-only")) {
      await prepareDevServer(root, [...projects.keys()].map(cacheFile));
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
