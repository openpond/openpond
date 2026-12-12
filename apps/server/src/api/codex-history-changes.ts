import { watch, type FSWatcher } from "node:fs";

// One bounded set per local server. Observe only resolved history files that
// were recently read, and only while a desktop stream is listening.
export function createCodexHistoryChanges() {
  const listeners = new Set<(sessionId: string) => void>();
  const files = new Map<string, { path: string; renew(): void; close(): void }>();

  function subscribe(listener: (sessionId: string) => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) for (const file of files.values()) file.close();
    };
  }

  function notify(sessionId: string) {
    for (const listener of listeners) listener(sessionId);
  }

  function track(sessionId: string, path: string) {
    if (!listeners.size) return false;
    const previous = files.get(sessionId);
    if (previous?.path === path) {
      previous.renew();
      return true;
    }
    previous?.close();
    if (files.size >= 64) return false;
    let watcher: FSWatcher;
    try {
      watcher = watch(path, { persistent: false });
    } catch {
      return false;
    }
    let closed = false;
    let pending: NodeJS.Timeout | undefined;
    const expiry = setTimeout(close, 150_000).unref();
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(expiry);
      clearTimeout(pending);
      watcher.close();
      files.delete(sessionId);
    }
    function flush() {
      pending = undefined;
      notify(sessionId);
    }
    files.set(sessionId, { path, renew: () => expiry.refresh(), close });
    watcher.on("change", event => {
      if (closed) return;
      if (event === "rename") {
        close();
        flush();
      } else {
        pending ??= setTimeout(flush, 200).unref();
      }
    });
    watcher.on("error", () => { if (!closed) { close(); flush(); } });
    return true;
  }

  return { subscribe, track, notify };
}
