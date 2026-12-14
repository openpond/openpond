import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { deferServerSchemas } from "./schema-bindings.js";

import { serverSchemas } from "./server-schemas.js";
import { bundleNode, fromRoot, makeExecutable } from "./shared-esbuild.js";

export async function bundleServer(stable = false): Promise<void> {
  // Incremental tsc and release bundling both write index.js. A frozen launch
  // must use a fresh bundle even when tsc considers its entry point unchanged.
  const outfile = fromRoot("apps", "server", "dist", stable ? "stable.js" : "index.js");
  const result = await bundleNode({
    entryPoints: [fromRoot("apps", "server", "src", "index.ts")],
    outfile,
    external: ["node-pty"],
    plugins: [serverSchemas],
    write: false,
    keepNames: true,
  });
  const entry = result.outputFiles?.[0];
  if (!entry) throw new Error("Server build produced no bundle");
  const source = deferServerSchemas(entry.text);
  const { code } = await transform(source, { platform: "node", format: "esm", target: "node24.18", minify: true });
  await writeFile(outfile, code);
  await makeExecutable(outfile);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bundleServer(process.argv.includes("--stable"));
}
