import { build } from "esbuild";
import type { Plugin } from "vite";

// Vite resolves even dynamic imports when transforming their parents. Defer
// the expensive work to load(), when the browser actually requests the view.
const views = new Set(["recharts", "docx-preview"]);
const prefix = "\0openpond-view:";

export function optionalViewDependencies(): Plugin {
  return {
    name: "openpond-optional-views",
    enforce: "pre",
    resolveId(id) {
      if (views.has(id)) return prefix + id;
    },
    async load(id) {
      if (!id.startsWith(prefix)) return;
      const name = id.slice(prefix.length);
      if (!views.has(name)) return;
      const result = await build({
        absWorkingDir: import.meta.dirname,
        entryPoints: [name],
        bundle: true,
        format: "esm",
        target: "esnext",
        write: false,
        define: { "process.env.NODE_ENV": '"development"' },
        external: ["react", "react-dom"],
        plugins: [{
          // Recharts' store shim uses require("react"). Route that through
          // the same React instance as the ESM imports in the workspace.
          name: "shared-react",
          setup(builder) {
            builder.onResolve({ filter: /^react$/ }, args =>
              args.kind === "require-call" ? { path: "react", namespace: "shared-react" } : undefined);
            builder.onLoad({ filter: /.*/, namespace: "shared-react" }, () => ({
              contents: 'import React from "react"; module.exports = React;',
            }));
          },
        }],
      });
      return result.outputFiles[0].text;
    },
  };
}
