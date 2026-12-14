import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Script, constants } from "node:vm";

// The packaging step embeds the digest of this exact source/cache pair.
// Only use V8 data from the installed runtime, never from the user's home.
declare const __SERVER_CACHE_DIGEST__: string;
// Hash the bytes directly. Decoding before validation would re-encode
// the whole bundle just to feed it into the digest.
const source = readFileSync(join(__dirname, "server.cjs"));

function readCache() {
  try {
    const data = readFileSync(join(__dirname, "server.v8"));
    const digest = createHash("sha256").update(source).update(data).digest("hex");
    if (digest === __SERVER_CACHE_DIGEST__) return data;
  } catch {
    // The JavaScript is sufficient for an installation without a cache.
  }
}

// V8 compiles the supplied source itself if its build or flags changed.
const script = new Script(source.toString("utf8"), {
  filename: __filename,
  cachedData: readCache(),
  importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
});
script.runInThisContext()(exports, require, module, __filename, __dirname, pathToFileURL(__filename).href);
