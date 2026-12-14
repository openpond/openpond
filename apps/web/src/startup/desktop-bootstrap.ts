import type { BootstrapPayload, WorkspaceBootstrapPayload } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../api/api-client";
import { resolveConnection } from "../api/connection";
import { startupRequest } from "./startup-request";

export function readDesktopBootstrap(connection: ClientConnection, signal: AbortSignal) {
  return apiFetch<BootstrapPayload>(connection, "/v1/bootstrap?deferProviderDiscovery=1", { signal });
}

export function hasDeferredHistory(payload: BootstrapPayload | null) {
  return Boolean(payload && "historyDeferred" in payload && payload.historyDeferred === true);
}

export async function loadDesktopStartup(
  connection: ClientConnection | Promise<ClientConnection>,
  signal: AbortSignal,
  initial = false,
) {
  // Fetch the workspace as soon as Electron connects, independently of
  // loading the preference schemas. Register hydration before the response
  // so an account change can still supersede it.
  const ready = Promise.resolve(connection);
  const workspace: Promise<WorkspaceBootstrapPayload> = ready.then(client => {
    signal.throwIfAborted();
    if (!initial) return readDesktopBootstrap(client, signal);
    performance.mark("openpond.startup.bootstrap.start");
    return apiFetch<WorkspaceBootstrapPayload>(
      client, "/v1/bootstrap?deferProviderDiscovery=1&projection=workspace&clientState=1", { signal },
    );
  });
  const [payload] = await Promise.all([
    workspace,
    Promise.all([ready, import("../lib/client-choice-storage")]).then(([client, { connectClientChoices }]) => {
      signal.throwIfAborted();
      return connectClientChoices(client, { signal, workspace: initial ? workspace : undefined });
    }),
  ]);
  if (initial) performance.mark("openpond.startup.bootstrap.end");
  // Keep the hydrated preferences in client-choice-storage only.
  const { clientState: _clientState, ...bootstrap } = payload;
  return bootstrap;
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
  const payload = startupRequest(signal => loadDesktopStartup(connection, signal, true), controller.signal, PRELOAD_TIMEOUT_MS);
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
