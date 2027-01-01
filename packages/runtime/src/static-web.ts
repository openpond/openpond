import { createReadStream, type Stats } from "node:fs";
import { promises as fs } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

type StaticWebLogger = {
  warn(message: string, metadata?: Record<string, unknown>): void;
};

type NextHandler = (request: IncomingMessage, response: ServerResponse) => void;
type StaticWebHandler = (request: IncomingMessage, response: ServerResponse, next: NextHandler) => void;

const API_PATH_PREFIXES = ["/v1/"];
const API_PATHS = new Set(["/health"]);
const ONE_YEAR_SECONDS = 31536000;

function staticSecurityHeaders(): Record<string, string> {
  return {
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };
}

function indexSecurityHeaders(desktop: boolean): Record<string, string> {
  // The installed renderer and API bind separate random loopback ports.
  // Only signed media lives on the API origin. Scripts stay same-origin.
  const media = desktop ? " http://127.0.0.1:*/v1/assets/ http://localhost:*/v1/assets/" : "";
  return {
    ...staticSecurityHeaders(),
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:" + media,
      "font-src 'self' data:",
      "media-src 'self' data: blob: https:" + media,
      "connect-src 'self' http: https: ws: wss:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join("; "),
  };
}

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function shouldPassToApi(request: IncomingMessage, pathname: string): boolean {
  if (API_PATHS.has(pathname)) return true;
  if (API_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true;
  return request.method !== "GET" && request.method !== "HEAD";
}

function contentType(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function safeResolve(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, "") || "index.html";
  const resolved = path.resolve(root, relative);
  const relativeToRoot = path.relative(root, resolved);
  if (relativeToRoot === "" || (!relativeToRoot.startsWith("..") && !path.isAbsolute(relativeToRoot))) {
    return resolved;
  }
  return null;
}

async function fileStat(filePath: string): Promise<Stats | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

function cacheControl(filePath: string): string {
  const normalized = filePath.split(path.sep).join("/");
  return normalized.includes("/assets/")
    ? `public, max-age=${ONE_YEAR_SECONDS}, immutable`
    : "no-cache";
}

function sendFile(request: IncomingMessage, response: ServerResponse, filePath: string, stat: Stats): void {
  response.writeHead(200, {
    ...staticSecurityHeaders(),
    "Content-Length": stat.size,
    "Content-Type": contentType(filePath),
    "Cache-Control": cacheControl(filePath),
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  createReadStream(filePath).pipe(response);
}

async function sendIndex({
  request,
  response,
  indexPath,
  desktop,
}: {
  desktop: boolean;
  request: IncomingMessage;
  response: ServerResponse;
  indexPath: string;
}): Promise<void> {
  let html = await fs.readFile(indexPath, "utf8");
  // The same build uses relative assets for Electron. HTTP routes can be
  // arbitrarily deep, so resolve shell assets from the web root when served.
  html = html.replace(/\b(src|href)(\s*=\s*)(["'])\.\/([^"']*)\3/g, "$1$2$3/$4$3");
  const body = Buffer.from(html, "utf8");
  response.writeHead(200, {
    ...indexSecurityHeaders(desktop),
    "Content-Length": body.byteLength,
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  response.end(body);
}

function sendNotFound(response: ServerResponse): void {
  response.writeHead(404, {
    ...staticSecurityHeaders(),
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-cache",
  });
  response.end("Not found");
}

export function createStaticWebHandler({
  logger,
  webRoot,
  desktop = false,
}: {
  desktop?: boolean;
  logger: StaticWebLogger;
  webRoot: string;
}): StaticWebHandler {
  const root = path.resolve(webRoot);
  const indexPath = path.join(root, "index.html");

  return (request, response, next) => {
    void (async () => {
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
      if (shouldPassToApi(request, requestUrl.pathname)) {
        next(request, response);
        return;
      }

      const resolved = safeResolve(root, requestUrl.pathname);
      if (!resolved) {
        sendNotFound(response);
        return;
      }

      const directStat = await fileStat(resolved);
      if (directStat) {
        if (resolved === indexPath) {
          await sendIndex({ request, response, indexPath, desktop });
          return;
        }
        sendFile(request, response, resolved, directStat);
        return;
      }

      if (path.extname(requestUrl.pathname)) {
        sendNotFound(response);
        return;
      }

      const indexStat = await fileStat(indexPath);
      if (indexStat) {
        await sendIndex({ request, response, indexPath, desktop });
        return;
      }

      logger.warn("web index not found", { webRoot: root, indexPath });
      sendNotFound(response);
    })().catch((error) => {
        logger.warn("web asset request failed", { webRoot: root, url: request.url, error });
        if (!response.headersSent) sendNotFound(response);
        else response.destroy(error instanceof Error ? error : undefined);
      });
  };
}
