import { pathToFileURL } from "node:url";

import { bundleNode, fromRoot, makeExecutable } from "./shared-esbuild.js";

export async function bundleServer(stable = false): Promise<void> {
  // Incremental tsc and release bundling both write index.js. A frozen launch
  // must use a fresh bundle even when tsc considers its entry point unchanged.
  const outfile = fromRoot("apps", "server", "dist", stable ? "stable.js" : "index.js");
  await bundleNode({
    entryPoints: [fromRoot("apps", "server", "src", "index.ts")],
    outfile,
    external: ["node-pty"],
    minify: true,
    keepNames: true,
  });
  await makeExecutable(outfile);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bundleServer(process.argv.includes("--stable"));
}
