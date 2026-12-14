import { globSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, normalizePath, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const openPondServerUrl = process.env.VITE_OPENPOND_SERVER_URL;
const openPondWebPort = Number.parseInt(process.env.OPENPOND_WEB_PORT ?? "17876", 10);

// A single tsc pass can rewrite the entire contracts graph. Applying each
// file to the live React tree replays effects against a partially updated graph.
// Vite invalidates the changed modules before this hook runs.
function batchContractUpdates(): Plugin {
  let contracts: string;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    name: "openpond-batch-contract-updates",
    apply: "serve",
    configResolved(config) {
      contracts = normalizePath(resolve(config.root, "../../packages/contracts/dist")) + "/";
    },
    hotUpdate({ file, modules }) {
      const { environment } = this;
      if (environment.name !== "client" || !file.startsWith(contracts) || !file.endsWith(".js")) return;
      if (!timer && !modules.length) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        environment.hot.send({ type: "full-reload", path: "*" });
      }, 1500);
      return [];
    },
    closeBundle() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

function excludeLocalVideosFromProduction(): Plugin {
  let outputRoot = "";
  return {
    name: "exclude-local-public-videos",
    apply: "build",
    configResolved(config) {
      outputRoot = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      // Local development may have downloaded public videos that are ignored
      // by Git. Production and CLI distributions resolve video URLs through
      // the content-addressed public manifest, so no local MP4 belongs in a
      // deterministic package even when it is not yet listed in that manifest.
      for (const relativePath of globSync("**/*.mp4", { cwd: outputRoot })) {
        rmSync(resolve(outputRoot, relativePath), { force: true });
      }
    },
  };
}

// Only production bundles need this pass. Keep the TypeScript parser off
// the dev server's startup path.
function workspaceSchemas(): Plugin {
  return {
    name: "openpond-workspace-schemas",
    apply: "build",
    async transform(source, id) {
      if (!id.includes("/packages/") || !source.includes(".object(")) return;
      const { deferSchemaShapes, workspacePackageJs } = await import("../../scripts/build/defer-schema-shapes");
      if (!workspacePackageJs.test(id)) return;
      return deferSchemaShapes(id, source, normalizePath(resolve(import.meta.dirname, "../../packages/harness/dist/deferred-object.js")));
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [react(), workspaceSchemas(), batchContractUpdates(), excludeLocalVideosFromProduction()],
  optimizeDeps: {
    // Browser proof pages are separate entry points. Only crawl the desktop
    // graph on launch. These ESM builds need no CommonJS conversion, and a
    // new icon should not invalidate the whole optimized dependency cache.
    entries: ["index.html"],
    exclude: ["lucide-react", "@aiden0z/pptx-renderer/browser", "pdfjs-dist", "katex"],
  },
  server: {
    host: "127.0.0.1",
    port: Number.isFinite(openPondWebPort) ? openPondWebPort : 17876,
    strictPort: true,
    proxy: openPondServerUrl
      ? {
          "/health": {
            target: openPondServerUrl,
            changeOrigin: true,
          },
          "/v1": {
            target: openPondServerUrl,
            changeOrigin: true,
            ws: true,
          },
        }
      : undefined,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
