import { createHash } from "node:crypto";
import { promises as fs, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

// These short-lived build processes walk thousands of small files. Hash one
// file at a time without a thread-pool round trip for every stat and read.
export function digest(paths: string[], buildOptions?: string): string {
  const hash = createHash("sha256");
  if (buildOptions !== undefined) hash.update(buildOptions).update("\0");
  function visit(file: string): void {
    hash.update(file).update("\0");
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat) {
      hash.update("missing\0");
    } else if (stat.isDirectory()) {
      for (const name of readdirSync(file).sort()) visit(path.join(file, name));
    } else {
      const bytes = readFileSync(file);
      hash.update(`${bytes.length}\0`).update(bytes);
    }
  }
  for (const file of paths) visit(file);
  return hash.digest("hex");
}

export async function ensureDevBuild(options: {
  inputs: string[];
  buildOptions?: string;
  outputs: string[];
  cacheFile: string;
  build: () => void | Promise<void>;
}): Promise<"built" | "cached"> {
  const inputs = digest(options.inputs, options.buildOptions);
  const outputs = digest(options.outputs);
  const cached = await fs.readFile(options.cacheFile, "utf8").catch(() => "");
  const receipt = JSON.stringify({ inputs, outputs, node: process.version });
  if (cached === receipt) return "cached";

  // A failed or interrupted build must never leave a valid receipt behind.
  await fs.rm(options.cacheFile, { force: true });
  await options.build();
  if (digest(options.inputs, options.buildOptions) !== inputs) return "built";
  await fs.mkdir(path.dirname(options.cacheFile), { recursive: true });
  await fs.writeFile(
    options.cacheFile,
    JSON.stringify({ inputs, outputs: digest(options.outputs), node: process.version }),
  );
  return "built";
}
