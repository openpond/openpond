import type { BootstrapPayload } from "@openpond/contracts";
import { browserLayoutStorage } from "./browser-layout-storage";
import { importArrangement } from "./rail-arrangements";
import { initialRecord, layoutName, layoutRecord, snapshot as parseLayout, type ChatTabRecord, type LayoutRecord, type WorkspaceLayout } from "./layout-record";

export function workspaceLayoutScope({ account, profile, preferences }: BootstrapPayload, project: string | null) {
  if (!(account.state === "signed_out" || account.state === "auth_error" ||
      (account.state === "signed_in" && account.profile?.id))) return "";
  const api = account.apiBaseUrl;
  const url = api && URL.canParse(api) ? api : account.baseUrl;
  return JSON.stringify([
    url && URL.canParse(url) ? new URL(url).origin : null,
    account.state, account.profile?.id ?? null, account.activeProfile?.handle ?? null,
    preferences.defaultTeamId?.trim() || null, profile.activeProfile, project,
  ]);
}

// Read the home layout alongside saved project selection. A restored project
// has a different key and will read its own arrangement as usual.
let initial: { scope: string; store: ReturnType<typeof createLayoutStore> } | undefined;
export function preloadHomeLayout(payload: BootstrapPayload) {
  const scope = workspaceLayoutScope(payload, null);
  if (!scope || !window.openpond?.workspaceLayouts) return;
  const store = createLayoutStore(scope);
  initial = { scope, store };
  void store.reload();
}

export function workspaceLayoutStore(scope: string) {
  return initial?.scope === scope ? initial.store : createLayoutStore(scope);
}

function read(raw: string | null) {
  if (raw === null) return { record: initialRecord(), invalid: false, newer: false };
  try {
    const value = JSON.parse(raw);
    if (value?.version > 1) return { record: initialRecord(), invalid: false, newer: true };
    const record = layoutRecord.parse(value);
    if (!record.arrangements) {
      if (record.current) record.current = importArrangement(record.current);
      if (record.undo) record.undo = importArrangement(record.undo);
      for (const item of record.named) item.layout = importArrangement(item.layout);
      record.arrangements = {};
    }
    return { record, invalid: false, newer: false };
  } catch {
    return { record: initialRecord(), invalid: true, newer: false };
  }
}

function shortcutPreferences({ order, hidden, pins, railSides }: WorkspaceLayout) {
  return { order, hidden, pins, railSides };
}

// One atomic record per device-local origin and stable account/workspace/project.
// Versioned keys leave older releases' data untouched. Never persist a session
// token, a transient connection UUID or the result of an unfiltered toJSON().
export function createLayoutStore(scope: string) {
  const listeners = new Set<() => void>();
  const native = window.openpond?.workspaceLayouts;
  const storage = native ?? browserLayoutStorage;
  let channel: BroadcastChannel | undefined;
  // Before a workspace has been identified, use the starter layout in memory.
  let ready = !scope;
  let readable = false;
  let revision: number | null = null;
  let generation = 0;
  let raw: string | null = null;
  let error = "";
  let disk = read(raw);
  let record = disk.record;
  let live = record.current;
  let pending = false;
  let state = snapshot();

  function snapshot() {
    return {
      ...record, current: live, ready,
      error: error || (disk.newer ? "This layout needs a newer app. Saved data will be preserved."
        : disk.invalid ? "The saved layout could not be restored. The original will be retained." : ""),
    };
  }
  function publish() {
    state = snapshot();
    listeners.forEach(listener => listener());
  }
  async function reload(conflict = false) {
    if (pending || !scope) return;
    const request = ++generation;
    try {
      const row = await storage.read(scope);
      if (request !== generation) return;
      const latest = row?.value ?? null;
      // An imported browser record has no committed database revision yet.
      revision = row && row.revision > 0 ? row.revision : null;
      readable = true;
      if (ready && latest === raw && !conflict && !error) return;
      raw = latest;
      disk = read(raw);
      // A rename or deletion in another window must not remount active tools.
      if (JSON.stringify(record.current) !== JSON.stringify(disk.record.current)) live = disk.record.current;
      record = disk.record;
      error = conflict ? "Another window changed this layout. Its latest arrangement was restored." : "";
    } catch { error = "Could not reload the workspace layout."; }
    ready = true;
    publish();
  }
  function subscribe(listener: () => void) {
    const preloaded = initial?.scope === scope && initial.store.subscribe === subscribe;
    initial = undefined;
    listeners.add(listener);
    const focused = () => { void reload(); };
    if (!native && !channel && typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("openpond.workspace.layouts");
      channel.onmessage = event => { if (event.data === scope) void reload(); };
    }
    window.addEventListener("focus", focused);
    if (!preloaded) void reload();
    return () => {
      listeners.delete(listener);
      window.removeEventListener("focus", focused);
      if (!listeners.size) { channel?.close(); channel = undefined; }
    };
  }

  // Serialize this window's writes. Both adapters atomically compare the
  // revision before replacing a record, including the first write.
  async function persist() {
    if (!ready || !readable || pending || disk.newer) return;
    ++generation;
    pending = true;
    const writing = record;
    try {
      const value = JSON.stringify(writing);
      const next = await storage.save({ scope, expected: revision, value, preserve: disk.invalid });
      pending = false;
      if (next === null) return void reload(true);
      revision = next;
      raw = value;
      const clear = disk.invalid || !!error;
      disk = { record: writing, invalid: false, newer: false };
      error = "";
      channel?.postMessage(scope);
      if (clear) publish();
      if (record !== writing) void persist();
    } catch {
      pending = false;
      error = "Could not save the workspace layout. Changes remain in this window.";
      publish();
    }
  }
  function update(change: Partial<LayoutRecord>, source?: WorkspaceLayout) {
    try {
      // The frequent resize path validates only the changed snapshot. Previously
      // checked named layouts and undo records can be reused without reparsing.
      const revision = record.revision + 1;
      let checked: LayoutRecord;
      if (source) {
        const current = parseLayout.parse(source);
        checked = { ...record, revision, current };
      } else {
        checked = layoutRecord.parse({ ...record, ...change, revision });
      }
      if (change.current && checked.current) {
        const { current } = checked;
        checked.shortcuts = shortcutPreferences(current);
        // Keep inactive presets in the same atomic record. The active one lives in current.
        const previous = record.current;
        if (previous?.arrangement !== current.arrangement) {
          const arrangements = { ...record.arrangements };
          if (previous?.arrangement) arrangements[previous.arrangement] = previous;
          if (current.arrangement) delete arrangements[current.arrangement];
          checked.arrangements = arrangements;
        }
      }
      // Preserve current's identity for unrelated menu changes. The shell uses
      // identity to distinguish a restore from its own geometry notification.
      record = { ...checked, current: change.current === undefined ? record.current : checked.current };
      if (change.current !== undefined) live = source ?? record.current;
      void persist();
      publish();
      return true;
    } catch {
      error = "Could not save this arrangement. Check the layout name and panel configuration.";
      publish();
      return false;
    }
  }
  function uniqueName(input: string, except?: string) {
    const name = layoutName.safeParse(input);
    if (!name.success || record.named.some(item => item.id !== except && item.name.toLowerCase() === name.data.toLowerCase())) {
      error = "Choose a unique layout name between 1 and 64 characters.";
      publish();
      return null;
    }
    return name.data;
  }
  function apply(layout: WorkspaceLayout | null, undo: WorkspaceLayout | null) {
    return update({ current: layout, undo }) ? record.current : undefined;
  }
  return {
    reload, subscribe, getSnapshot: () => state,
    saveChatTabs(chatTabs: ChatTabRecord) {
      if (JSON.stringify(record.chatTabs) === JSON.stringify(chatTabs)) return;
      if (!record.chatTabs && !chatTabs.open.length && !chatTabs.showDraft) return;
      update({ chatTabs });
    },
    save(layout: WorkspaceLayout) {
      if (live && JSON.stringify(live) === JSON.stringify(layout)) return live;
      return update({ current: layout }, layout) ? live : undefined;
    },
    saveAs(input: string) {
      const name = uniqueName(input);
      return !!(name && record.current && update({ named: [...record.named, {
        id: crypto.randomUUID(), name, layout: record.current,
      }] }));
    },
    rename(id: string, input: string) {
      const name = uniqueName(input, id);
      return !!name && update({ named: record.named.map(item => item.id === id ? { ...item, name } : item) });
    },
    replace(id: string) {
      const layout = record.current;
      return !!layout && update({ named: record.named.map(item => item.id === id ? { ...item, layout } : item) });
    },
    remove: (id: string) => update({ named: record.named.filter(item => item.id !== id) }),
    restore(id: string) {
      const item = record.named.find(saved => saved.id === id);
      return item ? apply(item.layout, record.undo) : undefined;
    },
    rememberArrangement: (undo: WorkspaceLayout) => update({ undo }),
    reset: () => apply(null, record.current),
    undo: () => record.undo ? apply(record.undo, null) : undefined,
  };
}
