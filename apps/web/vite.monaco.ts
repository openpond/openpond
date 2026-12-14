import { build } from "esbuild";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { normalizePath, type Plugin } from "vite";
import { digest, ensureDevBuild } from "../../scripts/build/content-cache.ts";

// Monaco's editor services must share the same API instance. Bundle its actual
// imports together on first use, while Vite still owns workers and React HMR.
export function onDemandMonaco(): Plugin {
  let pending: Promise<Map<string, string>> | undefined;
  return {
    name: "openpond-monaco",
    enforce: "pre",
    async resolveId(id) {
      if (!id.startsWith("monaco-editor/esm/") || id.includes("?")) return;
      const modules = await (pending ??= prepareEditor().catch(error => {
        pending = undefined;
        throw error;
      }));
      return modules.get(id);
    },
  };
}

async function prepareEditor() {
  const root = import.meta.dirname;
  const source = join(root, "src/components/workspace-diff/WorkspaceMonacoEditor.tsx");
  const scan = await build({
    absWorkingDir: root, entryPoints: [source], bundle: true, external: ["*"],
    write: false, metafile: true, format: "esm",
  });
  const imports = Object.values(scan.metafile.inputs).flatMap(input => input.imports)
    .map(item => item.path).filter(id => id.startsWith("monaco-editor/esm/") && !id.includes("?"));
  const inputs = [resolve(root, "../../pnpm-lock.yaml"), join(root, "vite.monaco.ts")];
  const key = digest(inputs, JSON.stringify(imports));
  const cache = join(root, "node_modules/.cache/openpond-editor", key);
  const entries = new Map(imports.map((id, i) => [id, normalizePath(join(cache, i + ".js"))]));
  await ensureDevBuild({
    cacheFile: cache + ".json", inputs, buildOptions: key, outputs: [cache],
    build: () => bundleEditor(root, cache, imports),
  });
  return entries;
}

async function bundleEditor(root: string, cache: string, imports: string[]) {
  const paths = imports.map(id => id.endsWith(".js") ? id : id + ".js");
  const result = await build({
    absWorkingDir: root, bundle: true, splitting: true, format: "esm", target: "esnext",
    entryPoints: Object.fromEntries(paths.map((id, i) => [String(i), id])),
    // A combined entry lets esbuild deduplicate styles across languages.
    stdin: { resolveDir: root, contents: paths.map(id => "import " + JSON.stringify(id)).join(";") },
    outdir: cache, write: false, loader: { ".ttf": "dataurl" },
    legalComments: "inline",
  });
  await mkdir(cache, { recursive: true });
  await Promise.all(result.outputFiles.map(async file => {
    if (file.path.endsWith("stdin.js") || (file.path.endsWith(".css") && !file.path.endsWith("stdin.css"))) return;
    const contents = /[\\/]\d+\.js$/.test(file.path) ? 'import "./stdin.css";\n' + file.text : file.contents;
    const temp = file.path + "." + process.pid + ".tmp";
    try {
      await writeFile(temp, contents);
      await rename(temp, file.path);
    } finally {
      await rm(temp, { force: true });
    }
  }));
}
