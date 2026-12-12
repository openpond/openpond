import type { BootstrapPayload } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../api/api-client";
import { resolveConnection } from "../api/connection";
import { startupRequest } from "./startup-request";

export function readDesktopBootstrap(connection: ClientConnection, signal: AbortSignal) {
  return apiFetch<BootstrapPayload>(connection, "/v1/bootstrap?deferProviderDiscovery=1", { signal });
}

export async function loadDesktopStartup(connection: ClientConnection, signal: AbortSignal) {
  const [payload] = await Promise.all([
    readDesktopBootstrap(connection, signal),
    // Start the bootstrap request and splash before loading the preference
    // schemas. Both reads still have to finish before the workspace opens.
    import("../lib/client-choice-storage").then(({ connectClientChoices }) => {
      signal.throwIfAborted();
      return connectClientChoices(connection, { signal });
    }),
  ]);
  return payload;
}

type DesktopBootstrapPreload = {
  controller: AbortController;
  connection: Promise<ClientConnection>;
  payload: Promise<BootstrapPayload>;
  expiresAt: number;
};
let initial: DesktopBootstrapPreload | null = null;
const PRELOAD_TIMEOUT_MS = 30_000;

/** Begin the first scoped read while the workspace modules load. */
export function preloadDesktopBootstrap(): void {
  if (initial) return;
  const connection = resolveConnection();
  const controller = new AbortController();
  const payload = startupRequest(async signal => loadDesktopStartup(await connection, signal), controller.signal, PRELOAD_TIMEOUT_MS);
  const preload = { controller, connection, payload, expiresAt: Date.now() + PRELOAD_TIMEOUT_MS };
  initial = preload;
  void payload.catch(() => releaseDesktopBootstrapPreload(preload));
}

export function desktopBootstrapPreload(): DesktopBootstrapPreload | null {
  if (initial && initial.expiresAt <= Date.now()) releaseDesktopBootstrapPreload(initial);
  return initial;
}

export function releaseDesktopBootstrapPreload(preload: DesktopBootstrapPreload | null): void {
  if (!preload || initial !== preload) return;
  initial = null;
  preload.controller.abort();
}
