import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync, watch } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { watchTeamInbox } from "@openpond/cloud";
import {
  assertStorageAncestors,
  atomicWriteFile,
  PersistenceError,
  readOptionalFile,
} from "@openpond/persistence";
import { digest, inboxDirectory } from "./team-inbox-store";

// A PID is local to one process namespace. Use a dedicated, empty SQLite
// file for its OS-backed writer lock. Never unlink it or use the app database:
// only watchers of the same contact should contend, even across containers.
function openElection(path: string) {
  assertStorageAncestors(dirname(path));
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const info = lstatSync(path);
  if (
    !info.isFile() || info.nlink !== 1 ||
    (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))
  )
    throw new PersistenceError({
      code: "UNSAFE_STORAGE_PATH",
      path,
      message: "The watcher lock must be a private regular file.",
      action: "Check the local OpenPond home and permissions.",
    });
  return new DatabaseSync(path, { timeout: 0 });
}

function claim(election: DatabaseSync) {
  try {
    election.exec("BEGIN IMMEDIATE");
    return true;
  } catch (error) {
    const code = (error as { errcode?: number }).errcode;
    if (code !== undefined && (code & 255) === 5) return false; // SQLITE_BUSY
    throw error;
  }
}

// One upstream subscription per contact. The signal in this private home
// carries no requests, credentials or authority. Each command must still
// fetch its own authorized view, including after a change of subscriber.
export async function* sharedUpdates(
  input: Parameters<typeof watchTeamInbox>[0],
  signal: AbortSignal,
) {
  const key = digest(JSON.stringify([input.api, input.web, input.credential]));
  const base = join(inboxDirectory(), key);
  const file = base + ".pulse";
  const election = openElection(base + ".watch.sqlite");
  try {
    if (!claim(election)) yield* follow(file, signal, election);
    if (signal.aborted) return;
    // Discard any pulse left by a killed leader. The server's ready frame
    // triggers a fresh authorized scan, including work received while offline.
    await rm(file, { force: true });
    for await (const event of watchTeamInbox(input, signal)) {
      await atomicWriteFile(file, randomUUID(), { privateParent: false });
      yield event;
    }
  } finally {
    try {
      if (election.isTransaction) await rm(file, { force: true });
    } finally {
      election.close();
    }
  }
}

async function* follow(file: string, signal: AbortSignal, election: DatabaseSync) {
  // Subscribe before reading. A single outstanding pulse covers changes
  // during a slow fetch. Watch the directory because each rename is atomic.
  let changed = false;
  let resume: (() => void) | undefined;
  let failure: Error | undefined;
  const notify = () => {
    changed = true;
    resume?.();
  };
  const watcher = watch(dirname(file), (_, name) => {
    if (!name || name === basename(file)) notify();
  });
  watcher.on("error", (error) => {
    failure = error;
    notify();
  });
  signal.addEventListener("abort", notify, { once: true });
  let previous: string | undefined;
  try {
    while (!signal.aborted) {
      if (failure) throw failure;
      changed = false;
      // Retain the last pulse through local election retries. A quiet
      // connection must not produce periodic reads of the remote mailbox.
      if (claim(election)) return;
      const pulse = await readOptionalFile(file);
      if (pulse && pulse !== previous && !signal.aborted) {
        previous = pulse;
        yield "dirty";
      }
      if (changed || signal.aborted) continue;
      // Recover locally from a missed file event or a killed process.
      // This timer never polls the inbox or an individual task.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        resume = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      resume = undefined;
    }
  } finally {
    signal.removeEventListener("abort", notify);
    watcher.close();
  }
}
