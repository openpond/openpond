import type { CodexStatus } from "@openpond/contracts";

type CodexProbe = {
  available: boolean;
  binaryPath: string | null;
  version: string | null;
  authHealth: CodexStatus["authHealth"];
  account: CodexStatus["account"];
  error: string | null;
};

export type CodexStatusService = {
  get(): CodexStatus;
  close(): Promise<void>;
  refresh(force?: boolean): Promise<CodexStatus>;
  set(status: CodexStatus): void;
};

export function createCodexStatusService(options: {
  detect: (signal: AbortSignal) => Promise<CodexProbe>;
  now?: () => number;
  ttlMs?: number;
}): CodexStatusService {
  const lifetime = new AbortController();
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 30_000;
  let status = emptyCodexStatus();
  let refreshedAt = 0;
  let inFlight: Promise<CodexStatus> | null = null;

  return {
    get: () => status,
    set(next) {
      status = next;
    },
    async close() {
      lifetime.abort();
      await inFlight;
    },
    refresh(force = false) {
      if (lifetime.signal.aborted) return Promise.resolve(status);
      if (!force && refreshedAt > 0 && now() - refreshedAt < ttlMs) return Promise.resolve(status);
      if (inFlight) return inFlight;
      const operation = options.detect(lifetime.signal).then((probe) => {
        if (lifetime.signal.aborted) return status;
        status = {
          available: probe.available,
          binaryPath: probe.binaryPath,
          version: probe.version,
          authHealth: probe.authHealth,
          account: probe.account,
          appServer: {
            status: status.appServer.status,
            lastError: probe.error,
          },
        };
        refreshedAt = now();
        return status;
      }).finally(() => {
        if (inFlight === operation) inFlight = null;
      });
      inFlight = operation;
      return operation;
    },
  };
}

function emptyCodexStatus(): CodexStatus {
  return {
    available: false,
    binaryPath: null,
    version: null,
    authHealth: "unknown",
    account: null,
    appServer: { status: "idle", lastError: null },
  };
}
