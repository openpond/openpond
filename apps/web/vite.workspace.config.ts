import { readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { digest } from "../../scripts/build/content-cache.ts";
import { devConfig } from "../../scripts/build/dev-runtime.ts";
import base from "./vite.dev.config.ts";
import { onDemandMonaco } from "./vite.monaco.ts";

// Linked packages change without any lockfile change. Include their verified
// outputs in Vite's optimizer key, including transitive workspace imports.
const { paths } = JSON.parse(readFileSync(devConfig, "utf8")).compilerOptions as {
  paths: Record<string, string[]>;
};
const packages = resolve(import.meta.dirname, "../../packages");
const outputs = new Set(
  Object.values(paths).map(([target]) => {
    const [name] = relative(packages, target).split(sep);
    return join(packages, name, "dist-dev");
  }),
);
const fingerprint = digest([...outputs]);

// Vite serves the same maps at <module>.map. Keep them available to DevTools
// without sending the original source as base64 in every renderer request.
function externalSourceMaps(): Plugin {
  return {
    name: "openpond-external-source-maps",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url;
        if (req.method !== "GET" || !url) return next();
        const [asset, query] = url.split("?");
        if (query && !/^(?:v|t)=[a-z0-9]+$/i.test(query)) return next();
        if (
          !asset.startsWith("/src/") &&
          !asset.includes("/deps/") &&
          !asset.includes("/dist-dev/")
        )
          return next();
        const filename = asset.slice(asset.lastIndexOf("/") + 1);
        if (!/^[\w@.-]+\.(?:tsx?|js)$/.test(filename)) return next();
        const end = res.end.bind(res);
        res.end = function (chunk: unknown, ...args: unknown[]) {
          if (
            typeof chunk === "string" &&
            res.statusCode === 200 &&
            String(res.getHeader("Content-Type")).includes("javascript")
          ) {
            const index = chunk.lastIndexOf("\n//# sourceMappingURL=data:application/json");
            if (index !== -1 && chunk.indexOf("\n", index + 1) === -1) {
              chunk = chunk.slice(0, index) + "\n//# sourceMappingURL=" + filename + ".map";
              res.removeHeader("Content-Length");
            }
          }
          return Reflect.apply(end, res, [chunk, ...args]);
        };
        next();
      });
    },
  };
}

export default defineConfig({
  ...base,
  cacheDir: process.env.OPENPOND_BENCHMARK_CACHE_DIR || base.cacheDir,
  // Keep the HTML and bootstrap requests responsive while Vite warms up.
  // Let the browser prioritize imports instead of recursively transforming
  // the entire workspace as soon as the dev runner probes main.tsx.
  server: { ...base.server, preTransformRequests: false },
  plugins: [
    ...(base.plugins ?? []),
    externalSourceMaps(),
    onDemandMonaco(),
    // A cold dev graph exceeds Chromium's default 250 resource entries.
    // Install the larger buffer before imports and again on any Vite reload.
    Boolean(process.env.OPENPOND_BENCHMARK_CACHE_DIR) && {
      name: "openpond-startup-benchmark",
      configureServer(server) {
        server.httpServer?.once("listening", () => console.log("OPENPOND_BENCHMARK_VITE_LISTENING"));
        let served = false;
        server.middlewares.use((req, res, next) => {
          if (!served && req.url === "/src/main.tsx") {
            res.once("finish", () => {
              if (!served && res.statusCode === 200) {
                served = true;
                console.log("OPENPOND_BENCHMARK_ENTRY_SERVED");
              }
            });
          }
          next();
        });
      },
      transformIndexHtml() {
        return [{ tag: "script", children: "performance.setResourceTimingBufferSize(10000)" }];
      },
    },
    { name: `openpond-workspace-${fingerprint}` },
  ],
  optimizeDeps: {
    ...base.optimizeDeps,
    // Explicit entries give the browser stable dependency URLs even on the
    // first launch. Discovery uses temporary versions until the next restart.
    // Add new CommonJS dependencies to include. Monaco loads on first use.
    noDiscovery: true,
    exclude: [...(base.optimizeDeps?.exclude ?? []), "monaco-editor"],
    include: [
      ...(base.optimizeDeps?.include ?? []),
      // Only expose the subpaths used by the renderer and browser SDK as
      // optimizer entries. Every extra entry splits shared code into more requests.
      "@openpond/contracts",
      "@openpond/contracts/browser-snapshots",
      "@openpond/contracts/html-visual-document",
      "@openpond/contracts/html-visuals",
      "@openpond/contracts/providers",
      "@openpond/contracts/requests",
      "@openpond/contracts/resource-setup",
      "@openpond/contracts/runtime",
      "@openpond/contracts/taskset-drafts",
      "@openpond/contracts/ui-theme.generated",
      "@openpond/contracts/workspaces",
      "@openpond/evals",
      "@openpond/evals/connected-evidence",
      "@openpond/evals/experiments",
      "@openpond/evals/graders",
      "@openpond/evals/human-review",
      "@openpond/evals/javascript-environment/contracts",
      "@openpond/evals/learning",
      "@openpond/evals/learning/reward-calibration-closure",
      "@openpond/evals/metrics",
      "@openpond/evals/rewards",
      "@openpond/evals/runs",
      "@openpond/evals/task-schema",
      "@openpond/evals/tasksets",
      "@openpond/evals/tool-learning",
      "@openpond/harness",
      "@openpond/harness/common",
      "@openpond/persistence/schemas/client-state",
      // Share the SDK's generated chunks with the workspace dependencies.
      "openpond-sdk/chat-drafts",
      "openpond-sdk/training",
      "@openpond/contracts/training",
      "@openpond/contracts/saved-work",
      "openpond-sdk/experiments",
      "openpond-sdk/model-starters",
      "openpond-sdk/model-projects",
      "openpond-sdk/taskset-catalog",
      "openpond-sdk/learning",
      "openpond-sdk/taskset-drafts",
      "openpond-sdk/model-batch-review",
    ],
  },
});
