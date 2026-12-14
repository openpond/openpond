import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { canonicalJson } from "openpond-sdk/chat-drafts";
import type { ExperimentDraft, ExperimentDraftRecord, ExperimentDraftSave } from "openpond-sdk/training";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatContextSelectionSchema, ChatContextOptionSchema, type ChatContextOption, type ChatContextSelection, type ChatContextTarget } from "@openpond/contracts";
import { chatResourceRequest } from "../api/chat-resource-api";
import type { ClientConnection } from "../api";
import { connectionQueryScope } from "../lib/query-scope";
import { ChatExperimentWorkspaceContext } from "../components/chat/ChatExperimentWorkspaceContext";
import { useProjectLearningScope } from "./useProjectLearningScope";
import { requestDesktopViewChange } from "../components/labs/lab-primary-tab-state";
import type { ManagedBenchmarkReview } from "@openpond/contracts/resource-setup";
import type { ModelSetupScope } from "../lib/resource-setup-prompt";
import { matchesRetainedBenchmarkReview } from "../lib/retained-benchmark-review";

export const ChatContextAccountScope = createContext("default");
export const CHAT_CONTEXT_REVIEW_REQUESTED = "openpond-chat-context-review-requested";

export function requestChatContextReview(sessionId: string | null, scope: string) {
  window.dispatchEvent(new CustomEvent(CHAT_CONTEXT_REVIEW_REQUESTED, { detail: { sessionId, scope } }));
}
const selections = new Map<string, ChatContextSelection | null>();
const pending = new Set<string>();
const configureDrafts = new Map<string, string>();
const listeners = new Set<() => void>();
type ChatContextCatalogPage = {
  options: ChatContextOption[];
  warning: string | null;
  nextDraftCursor: string | null;
};
type PagedContextQuery<T> = {
  data: T | undefined;
  error: Error | null;
  isPending: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
  refetch: () => Promise<unknown>;
};
type ContextSelectionOptions = { newExperiment?: boolean; configureDraft?: boolean; modelTrainingReview?: boolean;
  modelReviewOwner?: { actorId: string; teamId: string; apiOrigin: string }; benchmark?: ManagedBenchmarkReview };
export type ChatContextSelectionState = {
  associateTraining: (jobId: string, apiOrigin: string, draftId: string) => Promise<void>;
  selection: ChatContextSelection | null;
  selectionPending: boolean;
  selecting: boolean;
  configureDraftId: string | null;
  closeDraftEditor: () => void;
  catalog: PagedContextQuery<{ options: ChatContextOption[]; warning: string | null }>;
  setCatalogSource: (source: "dataset" | "model" | "experiment" | null) => void;
  refreshLocalCatalog: () => Promise<unknown>;
  runs: PagedContextQuery<{ runs: ChatContextOption[] }>;
  select: (target: ChatContextTarget | null, options?: ContextSelectionOptions) => Promise<boolean>;
  saveDraft: (draft: ExperimentDraft, base?: ExperimentDraftRecord | null) => Promise<ChatContextSelection>;
  selectionError: Error | null;
  moveToSession: (id: string) => void;
  scope: string;
  workspace: ModelSetupScope | null;
};
function publish(key: string, value: ChatContextSelection | null) { selections.set(key, value); for (const listener of listeners) listener(); }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useChatContextSelection(connection: ClientConnection | null, sessionId: string | null, scopeOverride?: string): ChatContextSelectionState {
  const inheritedScope = useContext(ChatContextAccountScope);
  const workspace = useContext(ChatExperimentWorkspaceContext);
  const hostedAvailable = Boolean(workspace?.actorId);
  const scope = `${connection ? connectionQueryScope(connection) : "disconnected"}:${scopeOverride ?? inheritedScope}`;
  const project = useProjectLearningScope();
  const { projectKey } = project;
  // Unsent choices belong to the active project. Persisted chats keep their
  // session identity when reached from Home or another project.
  const key = sessionId ? `${scope}:${sessionId}` : JSON.stringify([scope, "new", projectKey]);
  const activeKey = useRef(key); activeKey.current = key;
  const queries = useQueryClient();
  const pendingDraftSave = useRef<{ key: string; target: ChatContextTarget; update: ExperimentDraftSave } | null>(null);
  const staged = useSyncExternalStore(subscribe, () => selections.get(key), () => undefined);
  const selecting = useSyncExternalStore(subscribe, () => pending.has(key), () => false);
  const configureDraftId = useSyncExternalStore(subscribe, () => configureDrafts.get(key) ?? null, () => null);
  const [catalogSource, setCatalogSource] = useState<"dataset" | "model" | "experiment" | null>(null);
  const browseHostedModels = hostedAvailable && catalogSource === "model";
  const browseHostedDrafts = hostedAvailable && (catalogSource === "experiment" || catalogSource === "model");
  const catalogPages = useInfiniteQuery({ queryKey: ["chat-context-catalog", "pages", scope, sessionId], enabled: Boolean(connection && browseHostedDrafts), staleTime: 30_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: { nextDraftCursor: string | null }) => page.nextDraftCursor ?? undefined,
    queryFn: async ({ signal, pageParam }) => {
      const result = await chatResourceRequest<{ options: unknown; warning: string | null; nextDraftCursor: string | null }>(connection!, "dataset", {
        action: "context_catalog", payload: { source: "drafts", ...(sessionId ? { sessionId } : {}), ...(pageParam ? { draftCursor: pageParam } : {}) },
      }, signal);
      return { ...result, options: ChatContextOptionSchema.array().parse(result.options) };
    } });
  function sourceQuery(source: "local" | "models") {
    return { queryKey: ["chat-context-catalog", source, scope, source === "local" ? sessionId : null], enabled: Boolean(connection && (source === "local" ? catalogSource : browseHostedModels)), staleTime: 30_000,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const result = await chatResourceRequest<ChatContextCatalogPage>(connection!, "dataset", {
          action: "context_catalog", payload: { source: source === "local" ? "device" : source, ...(sessionId ? { sessionId } : {}) },
        }, signal);
        return { ...result, options: ChatContextOptionSchema.array().parse(result.options) };
      } };
  }
  const localCatalog = useQuery(sourceQuery("local"));
  const modelCatalog = useQuery(sourceQuery("models"));
  const catalog = { ...catalogPages,
    isPending: localCatalog.isPending || (browseHostedModels && modelCatalog.isPending) || (browseHostedDrafts && catalogPages.isPending),
    isFetching: localCatalog.isFetching || (browseHostedModels && modelCatalog.isFetching) || (browseHostedDrafts && catalogPages.isFetching),
    error: localCatalog.error ?? (browseHostedModels ? modelCatalog.error : null) ?? (browseHostedDrafts ? catalogPages.error : null),
    refetch: () => Promise.all([localCatalog.refetch(), ...(browseHostedModels ? [modelCatalog.refetch()] : []), ...(browseHostedDrafts ? [catalogPages.refetch()] : [])]),
    data: useMemo(() => {
      const pages = [
        localCatalog.data,
        browseHostedModels ? modelCatalog.data : undefined,
        ...(browseHostedDrafts ? catalogPages.data?.pages ?? [] : []),
      ].filter(page => page !== undefined);
      return pages.length ? {
        options: [...new Map(pages.flatMap(page => page.options).map(option => [canonicalJson(option.target), option])).values()]
          .filter(({ target }) => {
            if (!projectKey || (sessionId && target.sessionId === sessionId)) return true;
            if (target.kind === "experiment" && target.sessionId && target.scopeId) {
              return project.allowsChatBenchmark(target.sessionId, target.scopeId);
            }
            const kind = target.kind === "experiment" ? "benchmark" : target.kind;
            if (kind !== "model" && kind !== "dataset" && kind !== "benchmark") return true;
            return project.allows(kind, target.location === "cloud" || target.storedDraft ? "hosted" : "local",
              target.id, target.revision);
          }),
        warning: [...new Set(pages.map(page => page.warning).filter(Boolean))].join(" ") || null,
      } : undefined;
    }, [localCatalog.data, modelCatalog.data, catalogPages.data, browseHostedModels, browseHostedDrafts, project, projectKey, sessionId]),
  };
  const retained = useQuery({ queryKey: ["chat-context-selection", key], enabled: Boolean(connection && sessionId && !selecting), refetchInterval: 10_000,
    queryFn: async ({ signal }) => {
      const result = await chatResourceRequest<{ selection: unknown }>(connection!, "dataset", { action: "context_selection", payload: { sessionId } }, signal);
      const value = result.selection ? ChatContextSelectionSchema.parse(result.selection) : null;
      return value;
    } });
  const selection = sessionId ? retained.data === undefined ? staged ?? null : retained.data : staged ?? null;
  useEffect(() => {
    if (!connection || !sessionId) return;
    const changed = (event: Event) => {
      if ((event as CustomEvent<{sessionId:string}>).detail?.sessionId === sessionId) {
        void queries.invalidateQueries({ queryKey: ["chat-context-selection", key] });
        void queries.invalidateQueries({ queryKey: ["chat-context-catalog", "local", scope, sessionId] });
        void queries.invalidateQueries({ queryKey: ["chat-context-catalog", "pages", scope, sessionId] });
      }
    };
    window.addEventListener("openpond-resource-focus-changed", changed);
    return () => window.removeEventListener("openpond-resource-focus-changed", changed);
  }, [connection, sessionId, key, scope, queries]);
  const modelTarget = selection?.training
    ? selection.training.location === "cloud"
      ? { kind: "model" as const, id: selection.training.job.modelProjectId, location: "cloud" as const, teamId: selection.training.owner.teamId, apiOrigin: selection.training.apiOrigin }
      : { kind: "model" as const, id: selection.training.modelId, location: "local" as const }
    : selection?.model ? selection.target : null;
  const runPages = useInfiniteQuery({ queryKey: ["chat-context-model-runs", scope, modelTarget], enabled: Boolean(connection && modelTarget),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: { nextCursor: string | null }) => page.nextCursor ?? undefined,
    refetchInterval: 10_000,
    queryFn: async ({ signal, pageParam }) => {
      const result = await chatResourceRequest<{ runs: unknown; nextCursor: string | null }>(connection!, "dataset", {
        action: "context_runs", payload: { target: modelTarget, ...(pageParam ? { cursor: pageParam } : {}) },
      }, signal);
      return { ...result, runs: ChatContextOptionSchema.array().parse(result.runs) };
    } });
  const runs = { ...runPages, data: runPages.data ? {
    runs: [...new Map(runPages.data.pages.flatMap(page => page.runs).map(run => [canonicalJson(run.target), run])).values()],
  } : undefined };
  const select = useCallback(async (target: ChatContextTarget | null, options?: ContextSelectionOptions) => {
    if (!connection) throw new Error("Connect before selecting experiment context.");
    if (pending.has(key)) throw new Error("Wait for the current context selection to finish.");
    let approved = false;
    await requestDesktopViewChange(() => { approved = true; });
    if (!approved || activeKey.current !== key) return false;
    if (pending.has(key)) throw new Error("Wait for the current context selection to finish.");
    const saved = queries.getQueryData<ChatContextSelection | null>(["chat-context-selection", key]);
    if (sessionId && options?.configureDraft && !options.newExperiment && !options.modelTrainingReview &&
      saved?.localDraft && saved.draft?.operationType === "evaluate" && saved.target.sessionId === sessionId &&
      target?.kind === "experiment" && target.scopeId && canonicalJson(saved.target) === canonicalJson(target) &&
      (!options.benchmark || matchesRetainedBenchmarkReview(saved, options.benchmark, workspace))) {
      configureDrafts.set(key, saved.draft.id);
      for (const listener of listeners) listener();
      requestChatContextReview(sessionId, scope);
      return true;
    }
    pending.add(key); for (const listener of listeners) listener();
    try {
      // A read started before the user changed selection must never overwrite that selection.
      await queries.cancelQueries({ queryKey: ["chat-context-selection", key] });
      const result = await chatResourceRequest<{ selection: unknown }>(connection, "dataset", options?.benchmark ? {
        action: "context_prepare_benchmark", payload: { target, sessionId, ...options.benchmark },
      } : { action: "context_select", payload: {
        target, ...(options?.newExperiment ? { newExperiment: true } : {}),
        ...(options?.modelTrainingReview ? { modelTrainingReview: true } : {}),
        ...(options?.modelReviewOwner ? { modelReviewOwner: options.modelReviewOwner } : {}), ...(sessionId ? { sessionId } : {}),
      } });
      const value = result.selection ? ChatContextSelectionSchema.parse(result.selection) : null;
      if (activeKey.current !== key) return false;
      if ((options?.newExperiment || options?.configureDraft) && value?.draft) configureDrafts.set(key, value.draft.id);
      else configureDrafts.delete(key);
      await queries.cancelQueries({ queryKey: ["chat-context-selection", key] });
      publish(key, value);
      if (sessionId) queries.setQueryData(["chat-context-selection", key], value);
      if (options?.newExperiment || options?.benchmark) {
        void queries.invalidateQueries({ queryKey: ["chat-context-catalog", "local", scope, sessionId] });
        void queries.invalidateQueries({ queryKey: ["chat-context-catalog", "pages", scope, sessionId] });
      }
      if (sessionId) window.dispatchEvent(new CustomEvent("openpond-resource-focus-changed", { detail: { sessionId } }));
      if (value?.draft && (options?.newExperiment || options?.configureDraft)) requestChatContextReview(sessionId, scope);
      return true;
    } finally { pending.delete(key); for (const listener of listeners) listener(); }
  }, [connection, key, queries, scope, sessionId, workspace]);
  const associateTraining = useCallback(async (jobId: string, apiOrigin: string, draftId: string) => {
    if (!connection || !workspace?.teamId) throw new Error("The originating account is unavailable.");
    await queries.cancelQueries({ queryKey: ["chat-context-selection", key] });
    const result = await chatResourceRequest<{ selection: unknown }>(connection, "dataset", {
      action: "context_select", payload: { target: { kind: "training", id: jobId, location: "cloud",
        teamId: workspace.teamId, apiOrigin }, ...(sessionId ? { sessionId, sourceDraftId: draftId } : {}) },
    });
    const value = result.selection ? ChatContextSelectionSchema.parse(result.selection) : null;
    if (activeKey.current !== key) return;
    configureDrafts.delete(key); publish(key, value);
    if (sessionId) queries.setQueryData(["chat-context-selection", key], value);
    void queries.invalidateQueries({ queryKey: ["chat-context-model-runs", scope] });
    if (sessionId) window.dispatchEvent(new CustomEvent("openpond-resource-focus-changed", { detail: { sessionId } }));
  }, [connection, workspace?.teamId, key, sessionId, queries, scope]);
  const moveToSession = useCallback((id: string) => {
    const value = selections.get(key);
    if (value !== undefined) {
      const configuring = configureDrafts.get(key);
      if (configuring) configureDrafts.set(`${scope}:${id}`, configuring);
      publish(`${scope}:${id}`, value);
      queries.setQueryData(["chat-context-selection", `${scope}:${id}`], value);
    }
    if (!sessionId) { configureDrafts.delete(key); publish(key, null); }
  }, [key, scope, queries, sessionId]);
  const saveDraft = useCallback(async (raw: ExperimentDraft, base?: ExperimentDraftRecord | null) => {
    if (selection?.draft?.hostedEvaluationForm)
      throw new Error("Open this saved evaluation in its hosted editor to preserve its native settings.");
    const { ExperimentDraftSchema } = await import("openpond-sdk/training");
    const draft = ExperimentDraftSchema.parse(raw);
    if (!connection || !selection?.draft || selection.draft.id !== draft.id || (!selection.localDraft && !workspace?.teamId))
      throw new Error("Reopen the intended experiment in an OpenPond workspace before saving settings.");
    const local = selection.localDraft === true;
    if (pending.has(key)) throw new Error("Wait for the current experiment action to finish.");
    pending.add(key); for (const listener of listeners) listener();
    try {
      await queries.cancelQueries({ queryKey: ["chat-context-selection", key] });
      async function write(input: NonNullable<typeof pendingDraftSave.current>) {
        const response = await chatResourceRequest<{ saved: unknown; currentSaved: unknown; selection: unknown }>(connection!, "dataset", {
          action: "context_save_draft", payload: { ...(sessionId ? { sessionId } : {}), target: input.target, update: input.update },
        });
        return { saved: ChatContextSelectionSchema.parse(response.saved), currentSaved: ChatContextSelectionSchema.parse(response.currentSaved),
          focused: response.selection ? ChatContextSelectionSchema.parse(response.selection) : null };
      }
      let record = base === undefined ? selection.storedDraft ?? null : base;
      let result: Awaited<ReturnType<typeof write>> | null = null;
      if (pendingDraftSave.current?.key === key) {
        result = await write(pendingDraftSave.current);
        record = result.saved.storedDraft ?? null;
        pendingDraftSave.current = null;
      }
      if (activeKey.current !== key) throw new Error("The active chat or account changed. The draft remains in Experiments.");
      if (!result || canonicalJson(result.saved.draft) !== canonicalJson(draft)) {
        pendingDraftSave.current = { key, target: selection.target, update: {
          schemaVersion: "openpond.experimentDraftSave.v1", teamId: local ? "local" : workspace!.teamId!, projectId: record?.projectId ?? null,
          operationId: `draft-save-${crypto.randomUUID()}`,
          expectedRevision: local ? result?.saved.draftRevision ?? selection.draftRevision ?? 1 : record?.revision ?? 0,
          draft,
        } };
        result = await write(pendingDraftSave.current);
        pendingDraftSave.current = null;
      }
      const matchesSave = local
        ? result.saved.localDraft && result.currentSaved.draftRevision === result.saved.draftRevision
        : result.saved.storedDraft && result.currentSaved.storedDraft?.contentHash === result.saved.storedDraft.contentHash;
      if (!matchesSave || canonicalJson(result.saved.draft) !== canonicalJson(draft))
        throw new Error(`This ${draft.operationType === "evaluate" ? "Benchmark" : "training review"} changed elsewhere. Reopen the saved draft to load its current settings.`);
      if (activeKey.current !== key) return result.saved;
      await queries.cancelQueries({ queryKey: ["chat-context-selection", key] });
      publish(key, result.focused);
      if (sessionId) queries.setQueryData(["chat-context-selection", key], result.focused);
      void queries.invalidateQueries({ queryKey: ["chat-context-catalog", "pages", scope, sessionId] });
      void queries.invalidateQueries({ queryKey: ["unified-experiments"] });
      if (sessionId) window.dispatchEvent(new CustomEvent("openpond-resource-focus-changed", { detail: { sessionId } }));
      return result.saved;
    } finally { pending.delete(key); for (const listener of listeners) listener(); }
  }, [connection, selection, workspace?.teamId, key, queries, scope, sessionId]);
  const closeDraftEditor = useCallback(() => { configureDrafts.delete(key); for (const listener of listeners) listener(); }, [key]);
  const refreshLocalCatalog = () => connection ? Promise.all([
    queries.fetchQuery(sourceQuery("local")),
    ...(hostedAvailable ? [queries.fetchQuery(sourceQuery("models"))] : []),
  ]) : Promise.resolve();
  const selectionPending = Boolean(connection && sessionId && retained.isPending);
  return { associateTraining, selection, selectionPending, selecting, configureDraftId, closeDraftEditor, catalog, setCatalogSource, refreshLocalCatalog, runs, select, saveDraft, selectionError: retained.error, moveToSession, scope, workspace };
}
