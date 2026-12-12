import { clearCacheNamespaces, deleteCacheEntry, readCache, writeCache } from "@openpond/persistence";
import { contentHash } from "@openpond/harness/common";
import type { TrainingProject } from "openpond-sdk/training-projects";
import { hostedApiAuthHeaders } from "../openpond/hosted-api-access.js";

export const desktopCatalogKinds = ["models", "datasets", "releasedDatasets", "graders", "experiments", "trainingExecutions"] as const;
export type DesktopCatalogKind = typeof desktopCatalogKinds[number];
export type DesktopCatalogChange = { kind: DesktopCatalogKind | "authority"; snapshotId?: string };
export type DesktopCatalogMode = "snapshot" | "fresh" | "latest";
type Access = { apiBaseUrl: string; actorId?: string; teamId: string; token: string; isCurrent?(verifyPersonal: boolean): Promise<boolean> };
type Snapshot<T> = { value: T; updatedAt: string; refreshing: boolean; cached: boolean; snapshotId: string; refreshFailed?: boolean };
type CachedValue<T> = { authority: string; value: T };
type CacheEntry = { kind: DesktopCatalogKind; payload: CachedValue<unknown>; updatedAt: string };
type ColdLoad = { kind: DesktopCatalogKind; membership: Promise<string>; controller: AbortController; value: Promise<unknown> };
type ReadOptions<T> = {
  kind: DesktopCatalogKind;
  access: Access;
  projectId?: string | null;
  projectRevision?: () => Promise<string | number | null>;
  query: object;
  mode: DesktopCatalogMode;
  ttlMs?: number;
  load(signal?: AbortSignal): Promise<T>;
};
const namespace = (kind: DesktopCatalogKind) => `desktop.catalog.v2.${kind}`;
const legacyModels = "training.hosted-model-project-catalog.v1";
const maxAge = 24 * 60 * 60_000;
const maxPayloadBytes = 256 * 1024;
const maxEntries = 24;
const maxMemoryEntries = 32;

export class DesktopCatalogAccessError extends Error {
  readonly status = 403;
  constructor() { super("The account or workspace changed. Refresh and try again."); }
}

export class DesktopCatalogReadError extends Error {
  constructor(readonly status: number) { super(`Hosted catalog request failed (${status}).`); }
}

export function catalogReadFetch(fetchImpl: typeof fetch = fetch, ownerSignal?: AbortSignal): typeof fetch {
  return async (url, init) => {
    const timeout = AbortSignal.timeout(60_000);
    const signals = [timeout];
    if (ownerSignal) signals.push(ownerSignal);
    if (init?.signal) signals.push(init.signal);
    const signal = signals.length === 1 ? timeout : AbortSignal.any(signals);
    const response = await fetchImpl(url, { ...init, signal });
    if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 503) {
      void response.body?.cancel().catch(() => undefined);
      throw new DesktopCatalogReadError(response.status);
    }
    return response;
  };
}

function accessKey(access: Access) {
  return contentHash([access.apiBaseUrl, access.actorId, access.teamId, contentHash(access.token)]);
}

function errorStatus(error: unknown) {
  return error && typeof error === "object" && "status" in error ? error.status : undefined;
}

function isAccessDenial(error: unknown) {
  const status = errorStatus(error);
  return status === 401 || status === 403 || status === 404;
}

export function createDesktopCatalogCache(input: {
  home: string;
  resolveAccess(): Promise<Access>;
  notify?(kind: DesktopCatalogChange): void;
  warn?(): void;
  fetch?: typeof fetch;
}) {
  const pending = new Map<string, Map<string, Promise<Snapshot<unknown>>>>();
  const coldLoads = new Map<string, ColdLoad>();
  const membershipReads = new Map<string, Promise<string>>();
  const pageReads = new Map<string, Promise<unknown>>();
  const projectReads = new Map<string, Promise<Readonly<TrainingProject>>>();
  const memory = new Map<string, CacheEntry>();
  const epochs = new Map<DesktopCatalogKind, number>();
  const denied = new Set<string>();
  const refreshFailures = new Map<string, number>();
  const resolvedGenerations = new WeakMap<Access, number>();
  let writes = Promise.resolve();
  let authorityChanging = false;
  let authorityGeneration = 0;
  let revocationEpoch = 0;
  let lastIdentity: string | undefined;
  let accessRead: Promise<Access> | undefined;

  function currentAuthority(generation: number) {
    return !authorityChanging && authorityGeneration === generation;
  }

  function assertAuthority(generation: number) {
    if (!currentAuthority(generation)) throw new DesktopCatalogAccessError();
  }

  function serialize(work: () => Promise<void>): Promise<void> {
    const operation = writes.then(work);
    writes = operation.catch(() => input.warn?.());
    return operation;
  }

  function invalidate(kinds: readonly DesktopCatalogKind[], notify = true) {
    const generation = authorityGeneration;
    for (const kind of kinds) epochs.set(kind, (epochs.get(kind) ?? 0) + 1);
    projectReads.clear();
    pageReads.clear();
    for (const [key, entry] of memory) if (kinds.includes(entry.kind)) memory.delete(key);
    for (const [key, read] of coldLoads) {
      if (!kinds.includes(read.kind)) continue;
      read.controller.abort();
      coldLoads.delete(key);
    }
    refreshFailures.clear();
    return serialize(async () => {
      await clearCacheNamespaces(input.home, kinds.map(namespace));
      if (notify && currentAuthority(generation)) for (const kind of kinds) input.notify?.({ kind });
    });
  }

  function captureInvalidation(kinds: readonly DesktopCatalogKind[]) {
    const generation = authorityChanging ? undefined : authorityGeneration;
    return async () => {
      if (generation !== undefined && currentAuthority(generation)) await invalidate(kinds);
    };
  }

  async function revoke(identity: string, generation = authorityGeneration) {
    if (!currentAuthority(generation) || denied.has(identity)) return;
    if (denied.size >= 256) denied.delete(denied.keys().next().value!);
    denied.add(identity);
    revocationEpoch++;
    await invalidate(desktopCatalogKinds, false);
    if (currentAuthority(generation)) input.notify?.({ kind: "authority" });
  }

  async function resolveAccess() {
    const generation = authorityGeneration;
    assertAuthority(generation);
    const request = accessRead ??= input.resolveAccess();
    try {
      const access = { ...await request };
      assertAuthority(generation);
      resolvedGenerations.set(access, generation);
      return access;
    } catch (error) {
      assertAuthority(generation);
      const status = errorStatus(error);
      if (status === 401 || status === 403) {
        await revoke(lastIdentity ?? "anonymous", generation);
        throw new DesktopCatalogAccessError();
      }
      if (status === 503) throw new DesktopCatalogReadError(503);
      throw error;
    } finally { if (accessRead === request) accessRead = undefined; }
  }

  async function assertAccess(access: Access, verifyPersonal = true) {
    const generation = resolvedGenerations.get(access) ?? authorityGeneration;
    assertAuthority(generation);
    let current: boolean;
    try {
      current = access.isCurrent ? await access.isCurrent(verifyPersonal) : accessKey(await resolveAccess()) === accessKey(access);
    } catch (error) {
      assertAuthority(generation);
      const status = errorStatus(error);
      if (status === 401 || status === 403) {
        await revoke(accessKey(access), generation);
        throw new DesktopCatalogAccessError();
      }
      if (status === 503) throw new DesktopCatalogReadError(503);
      throw error;
    }
    assertAuthority(generation);
    if (!current) throw new DesktopCatalogAccessError();
  }

  function membership(access: Access, key: string) {
    const existing = membershipReads.get(key);
    if (existing) return existing;
    const request = (async () => {
      const headers = hostedApiAuthHeaders(access.token);
      headers.set("X-OpenPond-Team-Id", access.teamId);
      const response = await (input.fetch ?? fetch)(`${access.apiBaseUrl}/v1/teams`, {
        headers, redirect: "error", signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 401 || response.status === 403) throw new DesktopCatalogAccessError();
      if (!response.ok) throw new DesktopCatalogReadError(response.status);
      const data = await response.json() as { teams?: { teamId: string; role: string; status: string }[] };
      const team = data.teams?.find(team => team.teamId === access.teamId && team.status === "active");
      if (!team?.role) throw new DesktopCatalogAccessError();
      return team.role;
    })().finally(() => { membershipReads.delete(key); });
    membershipReads.set(key, request);
    return request;
  }

  function readProject(access: Access, projectId: string, load: () => Promise<TrainingProject>) {
    const generation = resolvedGenerations.get(access) ?? authorityGeneration;
    assertAuthority(generation);
    const key = contentHash([generation, accessKey(access), projectId]);
    const existing = projectReads.get(key);
    if (existing) return existing;

    const request = load().finally(() => {
      if (projectReads.get(key) === request) projectReads.delete(key);
    });
    projectReads.set(key, request);
    return request;
  }

  // Cursor pages and pending operations must never enter the persisted
  // catalog. Only share the upstream request while it is still running.
  function sharePage<T>(access: Access, query: object, load: () => Promise<T>): Promise<T> {
    const generation = resolvedGenerations.get(access) ?? authorityGeneration;
    assertAuthority(generation);
    if (!access.actorId) return load();
    const key = contentHash([generation, revocationEpoch, accessKey(access), query]);
    const pending = pageReads.get(key);
    if (pending) return pending as Promise<T>;
    const request = load().finally(() => {
      if (pageReads.get(key) === request) pageReads.delete(key);
    });
    pageReads.set(key, request);
    return request;
  }

  async function readUncached<T>(access: Access, load: () => Promise<T>): Promise<T> {
    const generation = resolvedGenerations.get(access) ?? authorityGeneration;
    const revocation = revocationEpoch;
    assertAuthority(generation);
    let value: T;
    try {
      value = await load();
    } catch (error) {
      assertAuthority(generation);
      if (revocationEpoch === revocation && isAccessDenial(error)) await revoke(accessKey(access), generation);
      throw error;
    }
    await assertAccess(access);
    if (revocationEpoch !== revocation) throw new DesktopCatalogAccessError();
    return value;
  }

  async function read<T>(opts: ReadOptions<T>): Promise<Snapshot<T>> {
    const generation = resolvedGenerations.get(opts.access) ?? authorityGeneration;
    // A catalog mutation can supersede a read while its account still has access.
    for (let attempt = 0; attempt < 2; attempt++) {
      assertAuthority(generation);
      const epoch = epochs.get(opts.kind) ?? 0;
      try {
        const snapshot = await readAtEpoch(opts, generation, epoch);
        assertAuthority(generation);
        if ((epochs.get(opts.kind) ?? 0) === epoch) return snapshot;
      } catch (error) {
        assertAuthority(generation);
        if ((epochs.get(opts.kind) ?? 0) === epoch || isAccessDenial(error)) throw error;
      }
    }
    throw new DesktopCatalogReadError(503);
  }

  async function readAtEpoch<T>(opts: ReadOptions<T>, generation: number, epoch: number): Promise<Snapshot<T>> {
    const { kind, access } = opts;
    if (!access.actorId) throw new DesktopCatalogAccessError();
    const identity = accessKey(access);
    const revocation = revocationEpoch;
    lastIdentity = identity;
    const current = () => currentAuthority(generation) && (epochs.get(kind) ?? 0) === epoch;
    const assertCurrent = () => {
      assertAuthority(generation);
      if (!current()) throw new DesktopCatalogReadError(503);
    };
    const fence = async (verifyPersonal: boolean) => {
      assertCurrent();
      await assertAccess(access, verifyPersonal);
      assertCurrent();
    };
    const key = contentHash([identity, opts.projectId ?? null, opts.query]);
    const workKey = `${kind}:${epoch}:${key}`;
    const membershipCheck = membership(access, `${generation}:${revocation}:${identity}`);
    const authorityCheck = Promise.all([membershipCheck, opts.projectRevision?.()]);
    void authorityCheck.catch(() => undefined);
    let stored: Awaited<ReturnType<typeof readCache<CachedValue<T>>>> = null;
    if (!memory.has(workKey)) {
      await writes;
      stored = await readCache<CachedValue<T>>(input.home, namespace(kind), key).catch(() => { input.warn?.(); return null; });
    }
    assertAuthority(generation);
    const storedEntry = stored ? { kind, payload: stored.payload, updatedAt: stored.updatedAt } : undefined;
    const candidate = memory.get(workKey) ?? storedEntry;
    let coldLoad: ColdLoad | undefined;
    if (!opts.projectRevision && !pending.has(workKey) &&
        (opts.mode === "fresh" || !candidate || Date.now() - Date.parse(candidate.updatedAt) >= maxAge)) {
      // The hosted collection independently authorizes this read. Keep its result
      // private until the live membership check and local authority fence succeed.
      coldLoad = coldLoads.get(workKey);
      if (!coldLoad) {
        const controller = new AbortController();
        void membershipCheck.catch(() => controller.abort());
        const value = fence(false).then(() => {
          controller.signal.throwIfAborted();
          return opts.load(controller.signal);
        });
        const read = { kind, membership: membershipCheck, value, controller };
        coldLoads.set(workKey, read);
        void Promise.allSettled([membershipCheck, value]).then(() => {
          if (coldLoads.get(workKey) === read) coldLoads.delete(workKey);
        });
        coldLoad = read;
      }
    }
    let role: string;
    let authority: string;
    try {
      const [currentRole, projectRevision] = await authorityCheck;
      role = currentRole;
      authority = contentHash([role, projectRevision ?? null]);
    } catch (error) {
      if (revocationEpoch === revocation &&
          (error instanceof DesktopCatalogAccessError || error instanceof DesktopCatalogReadError && isAccessDenial(error)))
        await revoke(identity, generation);
      throw error;
    }
    const snapshotId = contentHash([kind, key, authority]);
    const latestCandidate = memory.get(workKey) ?? storedEntry;
    const entry = latestCandidate?.payload.authority === authority ? latestCandidate : undefined;
    const age = entry ? Date.now() - Date.parse(entry.updatedAt) : Infinity;
    await fence(Boolean(entry && age < maxAge && opts.mode !== "fresh"));
    if (entry && age < maxAge && (!memory.has(workKey) || memory.get(workKey) === entry)) remember(workKey, entry);
    const refreshKey = `${workKey}:${authority}`;
    const retryAt = refreshFailures.get(refreshKey);
    if (entry && age < maxAge && opts.mode !== "fresh") {
      const refreshFailed = Boolean(retryAt && retryAt > Date.now());
      if (refreshFailed || opts.mode === "latest" || age < (opts.ttlMs ?? 15_000)) {
        return { value: entry.payload.value as T, updatedAt: entry.updatedAt, refreshing: false, cached: true, snapshotId, refreshFailed };
      }
    }
    let requests = pending.get(workKey);
    if (!requests) pending.set(workKey, requests = new Map());
    const scopedRequests = requests;
    let work = scopedRequests.get(authority) as Promise<Snapshot<T>> | undefined;
    if (!work) {
      work = (async () => {
        try {
          const shared = coldLoad && (coldLoad.membership === membershipCheck || await coldLoad.membership.catch(() => null) === role)
            ? coldLoad.value as Promise<T> : undefined;
          const value = await (shared ?? opts.load());
          await fence(true);
          denied.delete(identity);
          refreshFailures.delete(refreshKey);
          const updatedAt = new Date().toISOString();
          const payload = { authority, value };
          const persist = Buffer.byteLength(JSON.stringify(payload)) <= maxPayloadBytes;
          const changed = !entry || contentHash(entry.payload.value) !== contentHash(value);
          await serialize(async () => {
            if (!current()) return;
            if (persist) {
              await writeCache(input.home, namespace(kind), key, payload, { ttlMs: maxAge, maxEntries });
            } else if (latestCandidate) {
              await deleteCacheEntry(input.home, namespace(kind), key);
            }
          }).catch(() => undefined);
          await fence(false);
          if (persist) remember(workKey, { kind, payload, updatedAt });
          else memory.delete(workKey);
          if (entry && (changed || opts.mode === "snapshot")) input.notify?.({ kind, snapshotId });
          return { value, updatedAt, refreshing: false, cached: false, snapshotId };
        } catch (error) {
          if (isAccessDenial(error)) {
            // A write can replace this snapshot while the same owner loses access.
            if (revocationEpoch === revocation) await revoke(identity, generation);
          } else if (current() && entry && opts.mode === "snapshot") {
            if (refreshFailures.size >= maxEntries * desktopCatalogKinds.length) {
              const oldest = refreshFailures.keys().next().value;
              if (oldest) refreshFailures.delete(oldest);
            }
            refreshFailures.set(refreshKey, Date.now() + 15_000);
            input.notify?.({ kind, snapshotId });
          }
          throw error;
        } finally {
          scopedRequests.delete(authority);
          if (!scopedRequests.size) pending.delete(workKey);
        }
      })();
      scopedRequests.set(authority, work);
    }
    if (entry && age < maxAge && opts.mode === "snapshot") {
      void work.catch(() => undefined);
      return { value: entry.payload.value as T, updatedAt: entry.updatedAt, refreshing: true, cached: true, snapshotId };
    }
    return work;
  }

  function remember(key: string, entry: CacheEntry) {
    memory.delete(key);
    memory.set(key, entry);
    if (memory.size > maxMemoryEntries) memory.delete(memory.keys().next().value!);
  }

  const legacyCleanup = serialize(() => clearCacheNamespaces(input.home, [
    legacyModels, ...desktopCatalogKinds.map(kind => `desktop.catalog.v1.${kind}`),
  ])).catch(() => undefined);
  return { read, readProject, readUncached, sharePage, resolveAccess, assertAccess, invalidate, captureInvalidation, revoke, async beforeAuthorityChange() {
    authorityChanging = true;
    authorityGeneration++;
    accessRead = undefined;
    denied.clear();
    lastIdentity = undefined;
    await invalidate(desktopCatalogKinds, false);
    await legacyCleanup;
  }, afterAuthorityChange() {
    authorityChanging = false;
    input.notify?.({ kind: "authority" });
  } };
}

export type DesktopCatalogCache = ReturnType<typeof createDesktopCatalogCache>;
