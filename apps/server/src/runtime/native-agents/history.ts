import { NATIVE_WORKER_READ_ONLY_REASON } from "../native-worker-capabilities.js";
import { codexNativeChildren } from "../../codex-native-children.js";
import { codexHistoryThreadIdFromSessionId, loadCodexHistoryThreads } from "../../codex-history.js";
import { applyCodexHistorySidebarPreferences, loadCodexHistorySidebarPreferences } from "../../codex-history-sidebar-preferences.js";
import { ClaudeTaskProgress } from "@openpond/agent-runtime";
import { createHash } from "node:crypto";
import { handleNativeImporter } from "./importer.js";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { z } from "zod";
import { SessionSchema, TurnSchema, type RuntimeEvent, type Session } from "@openpond/contracts";
import { discoverSources, listSessions, readSession, inspectSessionBranches, collectorDirectory, collectorMachineId, collectorStatus, type NativeSource, type NativeSession, type NativeBranchChoice } from "@openpond/evals/native-conversations";
import type { SqliteStore } from "../../store/store.js";
import { readProvidersFile } from "../../openpond/provider-settings.js";
import { nativeAgentLaunch, type NativeAgentId } from "./config.js";
import { event } from "../../utils.js";
import { matchingNativeHistorySession, retainNativeSidebarShell } from "./history-sidebar.js";
import { nativeEventText as text, ownedNativeBoundaryIds } from "./history-ownership.js";
import { nativeCapabilityProbeKey, nativeCapabilityProbeKeys } from "./capability-probes.js";
const providerFor = { claude_code: "claude-code", opencode: "opencode", grok_build: "grok-build" } as const;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Read-only native acquisition, with local projections for the existing chat UI. No cloud admission. */
export function createNativeHistory(deps: { store: SqliteStore; storeDir: string; appendRuntimeEvent(value: RuntimeEvent): Promise<void>;
  workspaceAvailable?(cwd: string): Promise<boolean>;
  qualifyWorkspace?(input: { provider: NativeAgentId; sessionId: string; instanceId: string; cwd: string }): Promise<void>;
  canResume?(provider: NativeAgentId, cwd: string): Promise<boolean | { available: boolean; reason: string | null }> }) {
  const selected = new Map<string, { source: NativeSource; session: NativeSession; provider: NativeAgentId }>();
  const claudeMetadataCache = new Map<string, NativeSession>();
  const opening = new Map<string, Promise<Session>>();
  const workspaceFailures = new Map<string, string>();
  async function list(cursors: Record<string, string> = {}, retain = false, parent?: Session) {
    const directory = collectorDirectory(); const machineId = await collectorMachineId(directory);
    const file = await readProvidersFile(join(deps.storeDir, "providers.json"));
    const locations: Partial<Record<NativeSource["source"], string>> = {};
    for (const [source, provider] of Object.entries(providerFor)) {
      const home = file.providers[provider]?.sourceHome;
      if (home) locations[source as NativeSource["source"]] = source === "opencode" ? join(home, "opencode") : home;
    }
    const sources = (await discoverSources({ machineId, locations })).filter((source) => source.source in providerFor);
    const items: Array<{ id: string; source: string; title: string; cwd: string | null; updatedAt: string; nativeSessionId: string; sourceInstanceId: string }> = [];
    const warnings: string[] = [];
    const nextCursors: Record<string, string> = {};
    const shells = retain ? await deps.store.sessionShells() : [];
    let shellsChanged = false;
    for (const source of sources) {
      if (parent && (providerFor[source.source as keyof typeof providerFor] !== parent.provider ||
        (parent.metadata?.sourceInstanceId ? parent.metadata.sourceInstanceId !== source.instanceId :
          !parent.nativeAgent || parent.nativeAgent.instanceId !== nativeAgentLaunch(parent.nativeAgent.provider, file.providers[parent.nativeAgent.provider]).instanceId))) continue;
      if (Object.keys(cursors).length && !cursors[source.instanceId]) continue;
      if (!source.capabilities.history) { if (source.available && source.reason) warnings.push(`${source.source}: ${source.reason}`); continue; }
      const provider = providerFor[source.source as keyof typeof providerFor];
      try {
        const launch = nativeAgentLaunch(provider, file.providers[provider]);
        const probes = await nativeCapabilityProbeKeys(launch.sourceHome);
        const page = await listSessions(source, { limit: 50, cursor: cursors[source.instanceId], claudeMetadataCache,
          ...(parent ? { parentNativeSessionId: parent.nativeAgent?.sessionId ?? String(parent.metadata?.nativeSessionId ?? "") } : {}) });
        for (const session of page.items) {
          const id = hash([source.instanceId, session.nativeSessionId]);
          if (probes.has(nativeCapabilityProbeKey(provider, session.nativeSessionId))) {
            selected.delete(id);
            // A concurrent discovery refresh can observe session/new before its
            // registry append finishes. Reconcile only that known projection.
            const retained = shells.find((shell) => shell.provider === provider && shell.metadata?.sourceInstanceId === source.instanceId &&
              (shell.metadata?.nativeHistoryId === id || shell.id === `native-${id}`));
            if (retained && !retained.archived) {
              const updated = await deps.store.updateSession(retained.id, (current) => ({ ...current, archived: true }));
              if (updated) {
                shellsChanged = true;
                await deps.appendRuntimeEvent(event({ sessionId: updated.id, name: "session.updated", source: "server", data: { session: updated } }));
              }
            }
            continue;
          }
          selected.set(id, { source, session, provider });
          items.push({ id, source: provider, title: session.title, cwd: session.cwd, updatedAt: session.updatedAt, nativeSessionId: session.nativeSessionId, sourceInstanceId: source.instanceId });
          if (retain) {
            const result = await retainNativeSidebarShell(deps.store, shells, { id, source, session, provider, instanceId: launch.instanceId });
            if (result.changed) {
              shellsChanged = true;
              await deps.appendRuntimeEvent(event({ sessionId: result.session.id, name: "session.updated", source: "server", data: { session: result.session, retainedHistory: true } }));
            }
          }
        }
        if (page.nextCursor) nextCursors[source.instanceId] = page.nextCursor;
      } catch (error) { warnings.push(`${provider}: ${error instanceof Error ? error.message : "History unavailable"}`); }
    }
    if (retain) {
      const currentShells = shellsChanged ? await deps.store.sessionShells() : shells;
      for (const child of currentShells) {
        const parentNativeId = child.metadata?.nativeParentSessionId;
        if (typeof parentNativeId !== "string") continue;
        const childSource = sources.find(source => source.instanceId === child.metadata?.sourceInstanceId &&
          providerFor[source.source as keyof typeof providerFor] === child.provider);
        const parent = currentShells.find(candidate => {
          if (candidate.id === child.id || candidate.provider !== child.provider ||
            (candidate.nativeAgent?.sessionId !== parentNativeId && candidate.metadata?.nativeSessionId !== parentNativeId)) return false;
          if (typeof child.metadata?.sourceInstanceId === "string" && candidate.metadata?.sourceInstanceId === child.metadata.sourceInstanceId) return true;
          const native = candidate.nativeAgent;
          return Boolean(childSource && !candidate.metadata?.sourceInstanceId && native &&
            native.instanceId === nativeAgentLaunch(native.provider, file.providers[native.provider]).instanceId);
        });
        if (!parent || child.parentSessionId === parent.id) continue;
        const updated = await deps.store.updateSession(child.id, current => ({ ...current, parentSessionId: parent.id }));
        if (updated) await deps.appendRuntimeEvent(event({ sessionId: child.id, name: "session.updated", source: "server", data: { session: updated } }));
      }
    }
    return { sources, nextCursors, items: items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), warnings, collector: await collectorStatus(directory) };
  }
  async function selection(id: string) {
    if (!selected.has(id)) {
      const retained = await deps.store.getSession(`native-${id}`) ?? (await deps.store.sessionShells()).find((session) => session.metadata?.nativeHistoryId === id);
      let page = await list();
      const seen = new Set<string>();
      for (let index = 0; retained && !selected.has(id) && Object.keys(page.nextCursors).length && index < 100; index++) {
        const key = JSON.stringify(page.nextCursors);
        if (seen.has(key)) break;
        seen.add(key);
        page = await list(page.nextCursors);
      }
    }
    const item = selected.get(id); if (!item) throw new Error("Native history selection expired; refresh the source list.");
    return item;
  }
  async function open(id: string, branch?: NativeBranchChoice, retryWorkspace = false): Promise<Session> {
    const projectionId = branch ? hash([id, branch.leafId, branch.revision]) : id;
    const openingKey = branch ? hash([projectionId, branch.revision]) : projectionId;
    const existing = opening.get(openingKey); if (existing) return existing;
    const operation = (async () => {
      const item = await selection(id);
      const config = (await readProvidersFile(join(deps.storeDir, "providers.json"))).providers[item.provider];
      const launch = nativeAgentLaunch(item.provider, config);
      if ((await nativeCapabilityProbeKeys(launch.sourceHome)).has(nativeCapabilityProbeKey(item.provider, item.session.nativeSessionId)))
        throw new Error("Capability discovery sessions cannot be opened as user conversations.");
      if (branch && item.provider !== "claude-code") throw new Error("Explicit branch selection is only supported for Claude Code.");
      const retained = await readSession(item.source, item.session, branch ? { branchLeafId: branch.leafId, expectedBranchRevision: branch.revision }
        : item.provider === "claude-code" ? { latestBranch: true } : {});
      const native = retained.preview.sessions.find((session) => session.sessionId === (item.session.parentNativeSessionId ?? item.session.nativeSessionId));
      if (!native) throw new Error("Source history does not match the selected native session.");
      const instance = launch.instanceId;
      const shells = await deps.store.sessionShells();
      let owned = !branch ? matchingNativeHistorySession(shells, { id, source: item.source, session: item.session, provider: item.provider, instanceId: instance }) : undefined;
      let cwd = owned?.metadata?.nativeWorkspaceRecovered === true ? owned.nativeAgent?.cwd ?? owned.cwd : item.session.cwd;
      let workspaceAvailable = Boolean(cwd && (!deps.workspaceAvailable || await deps.workspaceAvailable(cwd)));
      let workspaceRecoveryError: string | null = null;
      let recoveredMetadata: Record<string, unknown> = {};
      let recovered = false;
      if (!branch && !item.session.parentNativeSessionId && !workspaceAvailable && deps.workspaceAvailable && deps.qualifyWorkspace) {
        const failureKey = hash([id, instance, cwd]);
        if (retryWorkspace) workspaceFailures.delete(failureKey);
        let activeWork = false;
        try {
          const priorFailure = workspaceFailures.get(failureKey);
          if (priorFailure) throw new Error(priorFailure);
          const assertIdle = async () => {
            if (owned && ((await deps.store.getSession(owned.id))?.status === "active" || (await deps.store.turnsForSession(owned.id, 10_000)).some(turn => turn.status === "in_progress"))) {
              activeWork = true;
              throw new Error("Active work must finish before its working folder can change.");
            }
          };
          await assertIdle();
          if (owned?.nativeAgent && (owned.nativeAgent.provider !== item.provider || owned.nativeAgent.instanceId !== instance || owned.nativeAgent.sessionId !== native.sessionId))
            throw new Error("Restore the original agent configuration to continue this conversation.");
          const appCwd = join(deps.storeDir, "workspaces", "native", id);
          await mkdir(appCwd, { recursive: true });
          await deps.qualifyWorkspace({ provider: item.provider, instanceId: instance, sessionId: native.sessionId, cwd: appCwd });
          if (!await deps.workspaceAvailable(appCwd)) throw new Error("The app workspace became inaccessible.");
          await assertIdle();
          recoveredMetadata = { nativeWorkspaceRecovered: true,
            nativeOriginalCwd: owned?.metadata?.nativeWorkspaceRecovered === true ? owned.metadata.nativeOriginalCwd : item.session.cwd,
            nativeResumeAvailable: true, nativeReadOnlyReason: null, nativeReadOnlyKind: null };
          if (owned) {
            const updated = await deps.store.updateSession(owned.id, current => {
              if (current.status === "active") { activeWork = true; throw new Error("Active work must finish before its working folder can change."); }
              return { ...current, cwd: appCwd, appId: null, appName: null, workspaceKind: undefined, workspaceId: null, workspaceName: null, localProjectId: null,
                nativeAgent: { provider: item.provider, instanceId: instance, sessionId: native.sessionId, cwd: appCwd }, metadata: { ...current.metadata, ...recoveredMetadata } };
            });
            if (!updated) throw new Error("The saved conversation is no longer available.");
            owned = updated;
            await deps.appendRuntimeEvent(event({ sessionId: updated.id, name: "session.updated", source: "server", data: { session: updated } }));
          }
          cwd = appCwd;
          workspaceAvailable = true;
          recovered = true;
        } catch (error) {
          workspaceRecoveryError = error instanceof Error ? error.message : "The agent could not resume this conversation in an app workspace.";
          if (!activeWork) workspaceFailures.set(failureKey, workspaceRecoveryError);
        }
      }
      const qualified = owned?.nativeAgent;
      const alreadyQualified = qualified?.provider === item.provider && qualified.instanceId === instance && qualified.sessionId === native.sessionId && qualified.cwd === cwd;
      const resume = !branch && !item.session.parentNativeSessionId && workspaceAvailable
        ? recovered || alreadyQualified || item.source.capabilities.nativeResume || await deps.canResume?.(item.provider, cwd!)
        : false;
      const canResume = typeof resume === "object" ? resume.available : Boolean(resume);
      const readOnlyKind = item.session.parentNativeSessionId ? "agent" : branch ? "branch" : !cwd ? "workspace_unknown" : !workspaceAvailable ? "workspace_missing" : canResume ? null : "agent";
      const readOnlyReason = item.session.parentNativeSessionId
        ? NATIVE_WORKER_READ_ONLY_REASON
        : branch
        ? "Read-only Claude branch snapshot. Open the original conversation to continue; this selected branch remains unchanged."
        : workspaceRecoveryError
          ? `Could not resume this conversation in an app workspace: ${workspaceRecoveryError}`
          : !cwd
          ? "This saved conversation has no working folder recorded. Check again to continue in an app workspace."
          : !workspaceAvailable
            ? "The working folder is unavailable. Your conversation is still here; check again to continue in an app workspace."
            : canResume ? null
              : typeof resume === "object" && resume.reason ? resume.reason
                : "This agent has not confirmed support for resuming the saved session. Check its installation and login in Connections, then check again.";
      const sessionId = owned?.id ?? `native-${projectionId}`;
      let session = owned ?? await deps.store.getSession(sessionId);
      const timestamp = item.session.updatedAt;
      if (!session) {
        session = SessionSchema.parse({ id: sessionId, hiddenFromDefaultSidebar: Boolean(item.session.parentNativeSessionId), parentSessionId: item.session.parentNativeSessionId ? shells.find(candidate => candidate.provider === item.provider && !candidate.metadata?.nativeWorker && (candidate.nativeAgent?.sessionId === item.session.parentNativeSessionId || candidate.metadata?.nativeSessionId === item.session.parentNativeSessionId) && (candidate.metadata?.sourceInstanceId === item.source.instanceId || (!candidate.metadata?.sourceInstanceId && candidate.nativeAgent?.instanceId === instance)))?.id ?? null : null, experience: "work", provider: item.provider, title: `${item.session.title}${branch ? `, Branch ${branch.leafId.slice(0, 8)}` : ""}`, appId: null, appName: null, cwd, codexThreadId: null, createdAt: timestamp, updatedAt: timestamp, status: "idle", pinned: false, archived: false, order: 0,
          nativeAgent: canResume ? { provider: item.provider, instanceId: instance, sessionId: native.sessionId, cwd: cwd! } : null,
          metadata: { nativeSessionId: item.session.nativeSessionId, nativeParentSessionId: item.session.parentNativeSessionId, ...(item.session.parentNativeSessionId ? { nativeWorker: true, nativeWorkerCanResume: false } : {}), nativeHistoryId: id, nativeHistoryProjection: true, nativeHistoryLoaded: true, sourceInstanceId: item.source.instanceId, sourceMachineId: item.source.machineId, nativeSource: item.source.source, nativeResumeAvailable: canResume, nativeSourceHash: native.contentHash, nativeReadOnlyReason: readOnlyReason, nativeReadOnlyKind: readOnlyKind, ...recoveredMetadata, ...(branch ? { nativeBranch: branch } : {}) } });
        await deps.store.insertSessionAtFront(session);
        await deps.appendRuntimeEvent(event({ sessionId, name: "session.started", source: "server", data: { session, retainedHistory: true } }));
      }
      if (item.session.parentNativeSessionId && session.nativeAgent) {
        session = await deps.store.updateSession(sessionId, current => ({ ...current, nativeAgent: null, metadata: { ...current.metadata, nativeResumeAvailable: false, nativeReadOnlyReason: readOnlyReason, nativeReadOnlyKind: "agent" } })) ?? session;
      }
      if (session.metadata?.nativeHistoryProjection && !session.nativeAgent && canResume && !session.metadata.nativeBranch) {
        const updated = await deps.store.updateSession(sessionId, (current) => ({ ...current, cwd, nativeAgent: { provider: item.provider, instanceId: instance, sessionId: native.sessionId, cwd: cwd! }, metadata: { ...current.metadata, nativeResumeAvailable: true, nativeReadOnlyReason: null, nativeReadOnlyKind: null } }));
        if (updated) { session = updated; await deps.appendRuntimeEvent(event({ sessionId, name: "session.updated", source: "server", data: { session, retainedHistory: true } })); }
      }
      const events = await deps.store.runtimeEventsForSession(sessionId);
      const existingIds = new Set(events.map((event) => event.id));
      const retainedTurns = await deps.store.turnsForSession(sessionId, 10_000);
      // A process can stop after the durable terminal write and before its UI
      // notification. Reconcile that gap without changing the recorded outcome.
      for (const turn of retainedTurns) {
        if (turn.status === "in_progress" || events.some((value) => value.turnId === turn.id && ["turn.completed", "turn.failed", "turn.interrupted"].includes(value.name))) continue;
        await deps.appendRuntimeEvent({ id: `native-recovery-${hash([turn.id, turn.status])}`, sessionId, turnId: turn.id, timestamp: turn.completedAt ?? timestamp, name: turn.status === "completed" ? "turn.completed" : turn.status === "failed" ? "turn.failed" : "turn.interrupted", source: "server", data: { retainedHistory: true } });
      }
      const ownedTurns = retainedTurns.filter((turn) => typeof turn.metadata?.nativePromptHash === "string");
      const ownedBoundaries = ownedNativeBoundaryIds(native, ownedTurns);
      const ownedIndexes = new Set(native.boundaries.filter((boundary) => ownedBoundaries.has(boundary.id)).flatMap((boundary) => Array.from({ length: boundary.end - boundary.start }, (_, index) => boundary.start + index)));
      let turnId: string | undefined;
      const nativeCalls = new Map<string, Record<string, unknown>>();
      const progressUpdates: Record<string, unknown>[] = [];
      const progress = new ClaudeTaskProgress(update => progressUpdates.push(update));
      for (const [index, sourceEvent] of native.events.entries()) {
        if (ownedIndexes.has(index)) continue;
        const eventId = `native-${hash([projectionId, sourceEvent.id, sourceEvent.kind === "message" && sourceEvent.role === "assistant" ? sourceEvent.content : null])}`;
        const common = { id: eventId, sessionId, timestamp: sourceEvent.occurredAt ?? timestamp, source: "provider" as const };
        let normalized: RuntimeEvent | null = null;
        if (sourceEvent.kind === "message" && sourceEvent.role === "user") { turnId = `native-turn-${hash([projectionId, sourceEvent.id])}`; normalized = { ...common, turnId, name: "turn.started", args: { prompt: text(sourceEvent.content) }, data: { retainedHistory: true, nativeProvider: session.provider, sourceEventId: sourceEvent.id } }; }
        else if (sourceEvent.kind === "message" && sourceEvent.role === "assistant") normalized = { ...common, turnId, name: "assistant.delta", output: text(sourceEvent.content), data: { retainedHistory: true, nativeMessageId: `native-message-${hash([projectionId, sourceEvent.id])}`, delta: text(sourceEvent.content) } };
        else if (sourceEvent.kind === "tool_call" || sourceEvent.kind === "tool_result") {
          const block = sourceEvent.content && typeof sourceEvent.content === "object" && !Array.isArray(sourceEvent.content) ? sourceEvent.content as Record<string, unknown> : {};
          const callId = sourceEvent.callId ?? sourceEvent.id;
          if (sourceEvent.kind === "tool_call") nativeCalls.set(callId, block);
          const call = nativeCalls.get(callId) ?? block;
          const action = typeof call.name === "string" ? call.name : "native_tool";
          const input = call.input && typeof call.input === "object" && !Array.isArray(call.input) ? call.input as Record<string, unknown> : {};
          const done = sourceEvent.kind === "tool_result";
          normalized = { ...common, turnId, name: done ? "tool.completed" : "tool.started", action: "native_tool",
            status: done ? "completed" : "started", data: { retainedHistory: true, callId: sourceEvent.callId, content: sourceEvent.content } };
          if (session.provider === "claude-code") {
            if (!done) progress.tool({ toolCallId: callId, title: action, rawInput: input });
            else progress.result({ ...block, tool_use_id: callId }, block.nativeToolResult);
          }
        }
        if (normalized && !existingIds.has(eventId)) await deps.appendRuntimeEvent(normalized);
        for (const update of progressUpdates.splice(0)) {
          const progressId = `${eventId}:progress`;
          if (!existingIds.has(progressId)) await deps.appendRuntimeEvent({ ...common, id: progressId, turnId, name: "tool.completed", action: "update_plan", status: "completed", data: { ...update, plan: update.entries, retainedHistory: true } });
        }
      }
      for (const boundary of native.boundaries.filter((entry) => entry.projection === "turn")) {
        if (ownedBoundaries.has(boundary.id)) continue;
        const request = native.events[boundary.start];
        if (!request) continue;
        const retainedTurnId = `native-turn-${hash([projectionId, request.id])}`;
        const status = boundary.terminal === "completed" ? "completed" : boundary.terminal === "failed" ? "failed" : "interrupted";
        const turn = TurnSchema.parse({ id: retainedTurnId, sessionId, providerTurnId: native.sessionId, prompt: text(request.content), startedAt: request.occurredAt ?? timestamp, completedAt: native.events[boundary.end - 1]?.occurredAt ?? timestamp, status, error: boundary.terminal === "unknown" ? "The retained source does not report a completion status." : null, metadata: { retainedHistory: true, sourceTerminal: boundary.terminal, sourceBoundaryId: boundary.id } });
        if (await deps.store.getTurn(retainedTurnId)) await deps.store.updateTurn(retainedTurnId, () => turn);
        else await deps.store.insertTurn(turn);
        const terminalId = `native-terminal-${hash([projectionId, boundary.id, boundary.revisionHash, boundary.terminal])}`;
        if (!existingIds.has(terminalId)) await deps.appendRuntimeEvent({ id: terminalId, sessionId, turnId: retainedTurnId, name: status === "completed" ? "turn.completed" : status === "failed" ? "turn.failed" : "turn.interrupted", timestamp: turn.completedAt!, source: "provider", data: { retainedHistory: true, sourceTerminal: boundary.terminal } });
      }
      if (session.metadata?.nativeHistoryProjection && (session.metadata.nativeHistoryLoaded === false || session.metadata.nativeReadOnlyReason !== readOnlyReason || session.metadata.nativeReadOnlyKind !== readOnlyKind)) {
        const updated = await deps.store.updateSession(sessionId, (current) => ({ ...current, metadata: { ...current.metadata,
          nativeHistoryLoaded: true, nativeSourceHash: native.contentHash,
          nativeResumeAvailable: canResume, nativeReadOnlyReason: readOnlyReason, nativeReadOnlyKind: readOnlyKind } }));
        if (updated) { session = updated; await deps.appendRuntimeEvent(event({ sessionId, name: "session.updated", source: "server", data: { session, retainedHistory: true } })); }
      }
      return session;
    })();
    opening.set(openingKey, operation);
    try { return await operation; }
    catch (error) {
      if (!branch) {
        const retained = (await deps.store.sessionShells()).find(session => session.metadata?.nativeHistoryId === id && !session.metadata.nativeBranch);
        if (retained?.metadata?.nativeHistoryLoaded === false) {
          const reason = `Could not open this conversation: ${error instanceof Error ? error.message : "History is unavailable. Try again."}`;
          const updated = await deps.store.updateSession(retained.id, current => ({ ...current, metadata: { ...current.metadata, nativeReadOnlyReason: reason } }));
          if (updated) await deps.appendRuntimeEvent(event({ sessionId: updated.id, name: "session.updated", source: "server", data: { session: updated } }));
        }
      }
      throw error;
    } finally { opening.delete(openingKey); }
  }
  const handle = async (action: string, payload: unknown, signal?: AbortSignal) => {
    if (action === "children") {
      const input = z.object({ parentSessionId: z.string().min(1).max(200), beforeOffset: z.number().int().nonnegative().optional(), cursors: z.record(z.string(), z.string()).optional() }).parse(payload);
      let parent = await deps.store.getSession(input.parentSessionId);
      if (!parent) {
        const threadId = codexHistoryThreadIdFromSessionId(input.parentSessionId);
        if (threadId) parent = (await loadCodexHistoryThreads({ onlyThreadIds: new Set([threadId]), metadataLimit: 1 }))[0]?.session ?? null;
      }
      if (!parent) throw new Error("Parent conversation is unavailable.");
      if (parent.provider === "codex") {
        const page = await codexNativeChildren(parent, input.beforeOffset);
        return { ...page, items: applyCodexHistorySidebarPreferences(page.items, await loadCodexHistorySidebarPreferences(deps.store)) };
      }
      if (parent.provider === "claude-code") {
        const page = await list(input.cursors, true, parent);
        return { items: await deps.store.sessionShells({ parentSessionId: parent.id }), cursors: page.nextCursors, beforeOffset: null };
      }
      return { items: await deps.store.sessionShells({ parentSessionId: parent.id }), beforeOffset: null };
    }
    if (action === "list") { const input = z.object({ cursors: z.record(z.string().max(200), z.string().max(4096)).optional(), retain: z.boolean().optional() }).parse(payload ?? {}); return list(input.cursors, input.retain); }
    if (action === "branches") {
      const { id } = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/) }).parse(payload);
      const item = await selection(id);
      return inspectSessionBranches(item.source, item.session);
    }
    if (action === "open") {
      const { id, branch, retryWorkspace } = z.object({ retryWorkspace: z.boolean().optional(), id: z.string().regex(/^[a-f0-9]{64}$/), branch: z.object({ leafId: z.string().min(1).max(200), revision: z.string().regex(/^[a-f0-9]{64}$/) }).optional() }).parse(payload);
      return open(id, branch, retryWorkspace);
    }
    if (action === "collector") return handleNativeImporter(payload, deps.storeDir, signal);
    throw new Error("Unknown native history action.");
  };
  // Discovery and opening share canonical session writes. A stale inventory must
  // never race another client into inserting the same source-qualified shell.
  let mutationQueue: Promise<unknown> = Promise.resolve();
  let conversationReads: Promise<unknown> = Promise.resolve();
  let retainedList: Promise<unknown> | null = null;
  function queueMutation<T>(work: () => Promise<T>): Promise<T> {
    const operation = mutationQueue.then(work);
    mutationQueue = operation.catch(() => undefined);
    return operation;
  }
  return (action: string, payload: unknown, signal?: AbortSignal): Promise<unknown> => {
    if (action === "collector" && payload && typeof payload === "object" &&
      "command" in payload && payload.command === "conversations") {
      const operation = conversationReads.then(() => {
        signal?.throwIfAborted();
        return handleNativeImporter(payload, deps.storeDir, signal, queueMutation);
      });
      conversationReads = operation.catch(() => undefined);
      return operation;
    }
    const firstRetainedPage = action === "list" && payload !== null && typeof payload === "object" &&
      Object.keys(payload).length === 1 && "retain" in payload && payload.retain === true;
    if (firstRetainedPage && retainedList) return retainedList;
    const operation = queueMutation(() => handle(action, payload, signal));
    if (firstRetainedPage) {
      retainedList = operation.finally(() => { retainedList = null; });
      return retainedList;
    }
    return operation;
  };
}
