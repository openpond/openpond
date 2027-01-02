import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveOpenPondHome } from "@openpond/persistence";
import { manageWatchService } from "@openpond/runtime";
import { IS_COMPILED_CLI } from "./build-mode";
import { CliUsageError } from "./common/args";

// Never resolve a persistent executable or renderer from a caller's checkout or PATH.
function argumentsForService(home: string) {
  const moduleFile = fileURLToPath(import.meta.url);
  const cli =
    path.basename(path.dirname(moduleFile)) === "chunks"
      ? path.resolve(path.dirname(moduleFile), "../cli.js")
      : moduleFile;
  const runner = IS_COMPILED_CLI ? [process.execPath] : [process.execPath, cli];
  const web = path.join(path.dirname(runner.at(-1)!), "web");
  if (
    (!IS_COMPILED_CLI && (path.basename(cli) !== "cli.js" || !existsSync(cli))) ||
    !existsSync(path.join(web, "index.html"))
  )
    throw new Error("Use the installed OpenPond CLI with its desktop interface to install the service.");
  const args = [
    ...runner,
    "__server",
    "web",
    "--home",
    home,
    "--web-root",
    web,
    "--host",
    "127.0.0.1",
    "--port",
    "0",
  ];
  if (args.some((value) => /[\p{Cc}\p{Cf}]/u.test(value)))
    throw new Error("Choose a home without control characters.");
  return args;
}

export async function watchService(action: string) {
  if (!["status", "install", "start", "stop", "remove"].includes(action))
    throw new CliUsageError("Check openpond watch --help.");
  const home = resolveOpenPondHome();
  return manageWatchService(
    home,
    action as Parameters<typeof manageWatchService>[1],
    action === "install" ? { program: argumentsForService(home), desktop: false } : undefined,
  );
}
