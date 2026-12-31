import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { acquireFileLock, PersistenceError, resolveOpenPondHome } from "@openpond/persistence";
import { InboxFailure } from "@openpond/cloud";
import type { InboxChallengeSchema } from "@openpond/contracts";
import type { z } from "zod";

export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export type Context = {
  contacts?: Record<string, Pick<Context, "leases" | "requests" | "uncertain" | "binding">>;
  client: string;
  name: string;
  team?: string;
  device?: string;
  grant: string;
  challenge?: z.infer<typeof InboxChallengeSchema>;
  pollAt?: number;
  state: "pending" | "active" | "expired" | "denied" | "cancelled";
  leases: Record<string, { deliveryId: string; lease: string }>;
  requests: Record<string, string>;
  uncertain?: string;
  binding?: {
    session: string;
    contactId: string;
    client: "codex" | "claude-code";
    revision: number;
    seen: string[];
    lastAttempt?: number;
    wake?: { id: string; expiresAt: number; started: boolean };
  };
};
export function inboxDirectory() {
  const dir = join(resolveOpenPondHome(), "team-inbox");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (
    !info.isDirectory() ||
    (process.getuid && (info.mode & 0o077 || info.uid !== process.getuid()))
  )
    throw new InboxFailure("private_home_required", 4);
  return dir;
}

function connectionPath(origin: string, connection: string) {
  return join(inboxDirectory(), digest(JSON.stringify([origin, connection])) + ".json");
}

// Writers publish complete snapshots with rename. A watcher only needs the
// last committed connection and never owns the writer's lock.
function snapshot(file: string) {
  try {
    const s = lstatSync(file);
    if (!s.isFile() || (process.getuid && (s.uid !== process.getuid() || s.mode & 0o077)))
      throw new InboxFailure("private_home_required", 4);
    return JSON.parse(readFileSync(file, "utf8")) as Context;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return undefined;
  }
}

function selected(state: Context | undefined, contact?: string): Context | undefined {
  if (!contact || state?.state !== "active" || state.name === contact) return state;
  // Never inherit the primary inbox or session state for another address.
  const active = state.contacts?.["@" + contact];
  return {
    client: state.client,
    team: state.team,
    state: "active",
    name: contact,
    grant: state.grant + "." + contact,
    requests: active?.requests ?? {},
    leases: active?.leases ?? {},
    binding: active?.binding,
    uncertain: active?.uncertain,
  };
}

export function watchContext(origin: string, connection: string, contact?: string) {
  return selected(snapshot(connectionPath(origin, connection)), contact);
}

export type InboxStore = Awaited<ReturnType<typeof local>>;

export async function local(origin: string, connection: string, contact?: string) {
  let parent: Context | undefined;
  const file = connectionPath(origin, connection);
  let release: () => Promise<void>;
  try {
    release = await acquireFileLock(file, 100);
  } catch (error) {
    if (error instanceof PersistenceError && error.issue.code === "STORAGE_BUSY")
      throw new InboxFailure("connection_busy", 5);
    throw error;
  }
  return {
    read(): Context | undefined {
      const state = snapshot(file);
      const current = selected(state, contact);
      parent = current === state ? undefined : state;
      return current;
    },
    save(state: Context) {
      if (parent && contact) {
        const { leases, requests, uncertain, binding } = state;
        parent.contacts ??= {};
        if (!parent.contacts["@" + contact] && Object.keys(parent.contacts).length >= 7)
          throw new InboxFailure("contact_limit", 5);
        parent.contacts["@" + contact] = { leases, requests, uncertain, binding };
        state = parent;
      }
      const temp = file + "." + randomUUID();
      writeFileSync(temp, JSON.stringify(state), { mode: 0o600, flag: "wx", flush: true });
      renameSync(temp, file);
    },
    clear() {
      rmSync(file, { force: true });
    },
    release,
  };
}
