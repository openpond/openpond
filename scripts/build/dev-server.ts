import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDevBuild } from "./content-cache.ts";
import { devConfig } from "./dev-runtime.ts";

// The workspace build lock covers publication. A single file lets old sessions
// keep using their lazy modules even as a new launch replaces the bundle.
export async function prepareDevServer(root: string, receipts: string[]) {
  const server = path.join(root, "apps/server");
  const outfile = path.join(server, "dist-dev/index.js");
  const result = await ensureDevBuild({
    cacheFile: path.join(root, "node_modules/.cache/openpond-dev-server.json"),
    inputs: [
      path.join(server, "src"),
      path.join(server, "tsconfig.json"),
      path.join(server, "package.json"),
      path.join(root, "tsconfig.base.json"),
      path.join(root, "pnpm-lock.yaml"),
      import.meta.filename,
      devConfig,
      ...receipts,
    ],
    outputs: [outfile, outfile + ".map"],
    async build() {
      const { build } = await import("esbuild");
      const { outputFiles } = await build({
        entryPoints: [path.join(server, "src/index.ts")],
        outfile,
        write: false,
        tsconfig: devConfig,
        platform: "node",
        format: "esm",
        target: "node24.18",
        keepNames: true,
        bundle: true,
        sourcemap: "linked",
        sourcesContent: false,
        external: ["node-pty", "esbuild"],
        logOverride: { "ignored-bare-import": "silent" },
        banner: {
          js: 'import {createRequire as __requireFromServer} from "node:module"; var require = __requireFromServer(import.meta.url);',
        },
        plugins: [
          {
            // This helper locates the live CLI relative to its own source URL.
            name: "dev-cli-source",
            setup(builder) {
              builder.onResolve({ filter: /^\.\/training\/chat-cli-environment\.js$/ }, () => ({
                path: "../src/training/chat-cli-environment.ts",
                external: true,
              }));
            },
          },
        ],
      });
      await mkdir(path.dirname(outfile), { recursive: true });
      for (const file of outputFiles) {
        const temporary = file.path + ".tmp";
        try {
          await writeFile(temporary, file.contents);
          await rename(temporary, file.path);
        } finally {
          await rm(temporary, { force: true });
        }
      }
    },
  });
  console.log(`server: ${result}`);
}
