import { createServer, type Server } from "node:http";
import { once } from "node:events";
import path from "node:path";
import { createStaticWebHandler } from "@openpond/runtime/static-web";
import { desktopLogger } from "./desktop-environment.js";

// The trusted origin is bound by this process before navigation. It only
// serves shipped assets. API calls still use the authenticated preload bridge.
export function createPackagedRenderer() {
  let server: Server | undefined;
  let pending: Promise<string> | undefined;

  async function start() {
    const serve = createStaticWebHandler({
      desktop: true,
      logger: desktopLogger(),
      webRoot: path.join(process.resourcesPath, "web"),
    });
    const assets = createServer((req, res) => {
      if (req.headers.host !== address.host) {
        res.writeHead(403).end();
        return;
      }
      serve(req, res, () => res.writeHead(404).end());
    });
    server = assets;
    assets.listen(0, "127.0.0.1");
    await once(assets, "listening");
    const bound = assets.address();
    if (!bound || typeof bound === "string") throw new Error("Could not start desktop renderer.");
    const address = new URL("http://127.0.0.1:" + bound.port);
    return address.href;
  }

  return {
    url() {
      return pending ??= start().catch(error => {
        pending = undefined;
        server?.close();
        throw error;
      });
    },
    close() {
      server?.close();
      server?.closeAllConnections();
    },
  };
}
