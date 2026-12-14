import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { transform } from "esbuild";
import { desktopEmptyDatabase } from "./desktop-empty-database.ts";
import { bundleNode, fromRoot } from "./shared-esbuild.ts";

// Evaluate the imports once in the target Electron runtime. The build process
// has no CLI entry argument, so the module exports its API without starting
// a server. Serialize afterwards to include the functions used during import.
const compile = String.raw`
  const { Script, constants } = require("node:vm");
  const fs = require("node:fs");
  const entry = require("node:path").resolve("index.js");
  const url = require("node:url").pathToFileURL(entry).href;
  const script = new Script(fs.readFileSync("server.cjs", "utf8"), {
    filename: "index.js",
    importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  });
  script.runInThisContext()(exports, require, module, entry, process.cwd(), url);
  fs.writeFileSync("server.v8", script.createCachedData());
`;

export async function stageDesktopServer(entry: string, output: string) {
  await mkdir(output, { recursive: true });
  // Keep the normal Node and SDK entry points ESM. The packaged
  // script uses an explicit CommonJS wrapper with the real launch URL.
  const [bundle, emptyDatabase] = await Promise.all([readFile(entry, "utf8"), desktopEmptyDatabase()]);
  const { code } = await transform(bundle.replace(/^#![^\n]*\n/, ""), {
    format: "cjs",
    platform: "node",
    target: "node24.18",
    minifyWhitespace: true,
    banner: '"use strict";',
    define: { "import.meta.url": "__serverUrl", __OPENPOND_EMPTY_DATABASE__: JSON.stringify(emptyDatabase) },
  });
  const source = `(function(exports,require,module,__filename,__dirname,__serverUrl){${code}\n})`;
  await writeFile(path.join(output, "server.cjs"), source);
  await writeFile(path.join(output, "package.json"), JSON.stringify({ type: "commonjs", private: true }));
  const electron = createRequire(fromRoot("apps/desktop/package.json"))("electron") as string;
  await promisify(execFile)(electron, ["--input-type=commonjs", "-e", compile], {
    cwd: output,
    env: { ELECTRON_RUN_AS_NODE: "1", SystemRoot: process.env.SystemRoot },
    timeout: 30_000,
  });
  const cache = await readFile(path.join(output, "server.v8"));
  const digest = createHash("sha256").update(source).update(cache).digest("hex");
  await bundleNode({
    entryPoints: [fromRoot("scripts/build/desktop-server-entry.ts")],
    outfile: path.join(output, "index.js"),
    format: "cjs", logLevel: "silent",
    define: {
      __SERVER_CACHE_DIGEST__: JSON.stringify(digest),
    },
  });
}
