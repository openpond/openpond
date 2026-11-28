import { ChatContextTargetSchema, type ChatContextTarget, type Session, type TrainingNavigationResponse } from "@openpond/contracts";
import { SessionResourceDraftSchema, type SessionResourceDraft } from "@openpond/contracts/requests";
import type { hostedModelScope } from "../../lib/hosted-model-scope";
import { sessionBenchmarkDraft } from "../../lib/session-benchmark";

export function sidebarResourceThreads(
  sessions: readonly Session[], visible: readonly Session[], models: TrainingNavigationResponse["projects"],
  workspace: ReturnType<typeof hostedModelScope>,
  selection: { session?: Session; context?: ChatContextTarget | null; modelId?: string; modelLimit: number },
) {
  const modelIds = new Set(models.map(model => model.id));
  const hostedIds = new Map(models.filter(model => workspace && model.hostedProjectId &&
    model.apiOrigin === workspace.apiOrigin && model.teamId === workspace.teamId)
    .map(model => [model.hostedProjectId!, model.id]));
  const draftFor = (session: Session) => SessionResourceDraftSchema.safeParse(session.metadata?.resourceDraft).data;
  const contextFor = (session: Session) => ChatContextTargetSchema.safeParse(session.metadata?.chatContextSelection).data;
  const draftModelId = (draft?: SessionResourceDraft) => draft?.kind === "model" && modelIds.has(draft.id) ? draft.id : undefined;
  const contextModelId = (target?: ChatContextTarget | null) => {
    if (target?.kind !== "model") return undefined;
    if (target.location === "local") return modelIds.has(target.id) ? target.id : undefined;
    if (workspace && target.teamId === workspace.teamId && target.apiOrigin === workspace.apiOrigin) return hostedIds.get(target.id);
  };
  const selectedModelId = selection.modelId && modelIds.has(selection.modelId) ? selection.modelId : selection.session
    ? draftModelId(draftFor(selection.session)) ?? contextModelId(contextFor(selection.session))
    : contextModelId(selection.context);
  const sidebarModels = models.slice(0, selection.modelLimit);
  if (selectedModelId && !sidebarModels.some(model => model.id === selectedModelId)) {
    const selectedModel = models.find(model => model.id === selectedModelId);
    if (selectedModel) sidebarModels.push(selectedModel);
  }
  const visibleModelIds = new Set(sidebarModels.map(model => model.id));
  const drafts = new Map(sessions.flatMap(owner => {
    const scope = sessionBenchmarkDraft(owner, workspace);
    return scope ? [[owner.id, { owner, scope }] as const] : [];
  }));
  const modelsById = new Map<string, Session[]>();
  const benchmarks = new Map<string, { owner: Session; name: string; chats: Session[] }>();
  const grouped = new Set<string>();

  for (const session of visible) {
    const metadata = session.metadata;
    const draft = metadata?.resourceDraft ? draftFor(session) : undefined;
    const target = metadata?.chatContextSelection ? contextFor(session) : undefined;
    const modelGroups = new Set([draftModelId(draft), contextModelId(target)]);
    for (const modelId of modelGroups) {
      if (!modelId || !visibleModelIds.has(modelId)) continue;
      const chats = modelsById.get(modelId) ?? [];
      chats.push(session);
      modelsById.set(modelId, chats);
      grouped.add(session.id);
    }

    const attached = target?.kind === "experiment" && target.location === "local" && target.sessionId && target.id === target.scopeId
      ? drafts.get(target.sessionId) : undefined;
    const benchmarkOwners = new Map<string, { owner: Session; name: string }>();
    if (draft?.kind === "benchmark" && drafts.has(session.id)) benchmarkOwners.set(session.id, { owner: session, name: drafts.get(session.id)?.scope.name ?? session.title });
    if (attached && attached.scope.id === target?.scopeId)
      benchmarkOwners.set(attached.owner.id, { owner: attached.owner, name: attached.scope.name });
    for (const [ownerId, owner] of benchmarkOwners) {
      const group = benchmarks.get(ownerId) ?? { ...owner, chats: [] };
      group.chats.push(session);
      benchmarks.set(ownerId, group);
      grouped.add(session.id);
    }
  }
  return { modelsById, benchmarks, grouped, selectedModelId, sidebarModels };
}
