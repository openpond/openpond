import { globSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export function devConfigPath(root: string): string {
  return path.join(root, "node_modules/.cache/openpond-dev-paths.json");
}

export const devConfig = devConfigPath(path.resolve(import.meta.dirname, "../.."));

// tsx, esbuild and Vite share the packages' real public subpaths, including
// wildcard exports. Never replace dist or a compiler's incremental state in dev.
export async function writeDevConfig(packages: string[]): Promise<void> {
  const paths: Record<string, string[]> = {};
  for (const directory of packages) {
    const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
    for (const [key, value] of Object.entries(manifest.exports) as [
      string,
      { import?: string },
    ][]) {
      if (!value.import?.startsWith("./dist/")) continue;
      const target = path.join(directory, "dist-dev", value.import.slice("./dist/".length));
      paths[manifest.name + key.slice(1)] = [target.split(path.sep).join("/")];
    }
  }
  const config = JSON.stringify({ compilerOptions: { paths } });
  if ((await readFile(devConfig, "utf8").catch(() => "")) === config) return;
  await mkdir(path.dirname(devConfig), { recursive: true });
  await writeFile(devConfig + ".tmp", config);
  await rename(devConfig + ".tmp", devConfig);
}

// Emit modules separately so imports stay external and a dependency edit
// doesn't require rebuilding its consumers. Map paths refer to the final dir.
export async function emitDevModules(root: string, staging: string): Promise<void> {
  const src = path.join(root, "src");
  const entryPoints = globSync("**/*.ts", { cwd: src })
    .filter((file) => !file.endsWith(".d.ts"))
    .map((file) => path.join(src, file));
  const { build } = await import("esbuild");
  const outdir = path.join(root, "dist-dev");
  const { outputFiles } = await build({
    entryPoints,
    outbase: src,
    outdir,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
    sourcemap: true,
  });
  const directories = new Set<string>();
  for (const file of outputFiles) {
    const destination = path.join(staging, path.relative(outdir, file.path));
    const directory = path.dirname(destination);
    if (!directories.has(directory)) {
      await mkdir(directory, { recursive: true });
      directories.add(directory);
    }
    await writeFile(destination, file.contents);
  }
}
