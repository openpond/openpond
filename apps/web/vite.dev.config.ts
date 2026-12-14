import { readFileSync } from "node:fs";
import { readFile, rename, rm } from "node:fs/promises";
import { ensureDevBuild } from "../../scripts/build/content-cache.ts";
import { basename, resolve } from "node:path";
import { build } from "esbuild";
import { defineConfig, normalizePath, type Plugin } from "vite";
import { devConfig } from "../../scripts/build/dev-runtime.ts";
import base from "./vite.config.ts";
import { optionalViewDependencies } from "./vite.optional.ts";

const { paths } = JSON.parse(readFileSync(devConfig, "utf8")).compilerOptions as {
  paths: Record<string, string[]>;
};

const alias = Object.entries(paths).map(([name, [target]]) => ({
  find: new RegExp(`^${name.replaceAll(".", "\\.").replace("*", "(.+)")}$`),
  replacement: target.replace("*", "$1"),
}));

// Each icon barrel should take one request. Keep local modules external for HMR.
function bundleIcons(): Plugin {
  const barrels = new Set(
    ["icons.ts", "startup-icons.ts"].map((name) =>
      normalizePath(resolve(import.meta.dirname, "src/components", name)),
    ),
  );
  return {
    name: "openpond-dev-icons",
    enforce: "pre",
    async load(id) {
      if (!barrels.has(id)) return;
      // Lucide changes with the lockfile. Local icon components remain
      // external so edits to them continue through normal hot reload.
      const output = resolve(import.meta.dirname, "node_modules/.cache/openpond-icons", basename(id) + ".js");
      await ensureDevBuild({
        cacheFile: output + ".json",
        inputs: [id, resolve(import.meta.dirname, "vite.dev.config.ts"), resolve(import.meta.dirname, "../../pnpm-lock.yaml")],
        outputs: [output],
        async build() {
          const tmp = output + "." + process.pid + ".tmp";
          try {
            await build({
              entryPoints: [id],
              bundle: true,
              outfile: tmp,
              format: "esm",
              external: ["react", "./startup-icons", "./icons/Duck"],
            });
            await rename(tmp, output);
          } finally {
            await rm(tmp, { force: true });
          }
        },
      });
      return readFile(output, "utf8");
    },
  };
}

export default defineConfig({
  ...base,
  cacheDir: "node_modules/.vite-openpond",
  plugins: [...(base.plugins ?? []), bundleIcons(), optionalViewDependencies()],
  server: {
    ...base.server,
    // Transform the slow entry points in parallel with navigation. This does
    // not import them into the renderer or crawl the rest of the workspace.
    warmup: {
      clientFiles: [
        "./src/main.tsx",
        "./src/App.tsx",
        "./src/workspace.css",
        "./src/app/AppRuntimeView.tsx",
        "./src/components/app-shell/MainPane.tsx",
        "./src/components/chat/Composer.tsx",
      ],
    },
  },
  resolve: { ...base.resolve, alias },
  optimizeDeps: {
    ...base.optimizeDeps,
    // Both xterm packages supply standalone ESM builds.
    exclude: [...(base.optimizeDeps?.exclude ?? []), "@xterm/addon-fit", "@xterm/xterm"],
    // Seed common dependencies so the first navigation can use them immediately.
    include: [
      "react",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-dom",
      "react-dom/client",
      "@tanstack/react-query",
      "dayjs",
      "dayjs/plugin/relativeTime",
      "dockview-react",
      "zod",
      "yaml",
      "@openpond/evals > ajv/dist/2020.js",
      "esbuild",
      "@openpond/cloud > js-yaml",
    ],
  },
});
