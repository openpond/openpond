import { globSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { ensureDevBuild } from "./content-cache.ts";
import { devConfig } from "./dev-runtime.ts";
import { bundleNode, fromRoot } from "./shared-esbuild.ts";
import { desktopAnalyticsConfig } from "../../apps/desktop/src/desktop-analytics-config.ts";

export async function bundleDesktop(dev = false): Promise<void> {
  const analytics = desktopAnalyticsConfig(process.env, true);
  if (process.env.OPENPOND_POSTHOG_TOKEN && !analytics && process.env.OPENPOND_ANALYTICS_ENABLED !== "0") {
    throw new Error("Desktop analytics requires a public project token and valid HTTPS ingestion host.");
  }
  const options = JSON.stringify(analytics);
  if (!dev) return emitDesktop(options);

  // Reused servers may have older workspace emits. Track the files the
  // bundler will actually resolve, including the direct theme source alias.
  const result = await ensureDevBuild({
    cacheFile: fromRoot("node_modules/.cache/openpond-dev-desktop.json"),
    inputs: [
      import.meta.filename,
      fromRoot("scripts/build/shared-esbuild.ts"),
      fromRoot("apps/desktop/src"),
      fromRoot("apps/desktop/package.json"),
      fromRoot("apps/desktop/tsconfig.json"),
      fromRoot("packages/contracts/src/ui-theme.generated.ts"),
      fromRoot("tsconfig.base.json"),
      fromRoot("pnpm-lock.yaml"),
      devConfig,
      ...globSync("packages/*/dist-dev", { cwd: fromRoot() }).sort().map(dir => fromRoot(dir)),
    ],
    buildOptions: options,
    outputs: [fromRoot("apps/desktop/dist/main.js"), fromRoot("apps/desktop/dist/preload.js")],
    build: () => emitDesktop(options, devConfig),
  });
  console.log(`desktop: ${result}`);
}

async function emitDesktop(analytics: string, tsconfig?: string): Promise<void> {
  await bundleNode({
    tsconfig,
    entryPoints: [fromRoot("apps", "desktop", "src", "main.ts")],
    outfile: fromRoot("apps", "desktop", "dist", "main.js"),
    external: ["electron"],
    // Reduce the code Electron must parse before it can spawn the server.
    minify: !tsconfig,
    keepNames: !tsconfig,
    // A supervised dev launch may reuse a running server and its older contract emits.
    alias: { "@openpond/contracts/ui-theme.generated": fromRoot("packages", "contracts", "src", "ui-theme.generated.ts") },
    define: {
      __OPENPOND_DESKTOP_ANALYTICS__: analytics,
    },
  });
  await bundleNode({
    tsconfig,
    entryPoints: [fromRoot("apps", "desktop", "src", "preload.ts")],
    outfile: fromRoot("apps", "desktop", "dist", "preload.js"),
    external: ["electron"],
    format: "cjs",
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bundleDesktop(process.argv.includes("--dev-runtime"));
}
