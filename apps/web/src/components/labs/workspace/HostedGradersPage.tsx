import { CollectionNextPage, collectionRows } from "../../workspace/ui/CollectionNextPage";
import { CatalogRefreshButton } from "./CatalogRefreshButton";
import { catalogAccessDenied, catalogStatus } from "./workspace-transport";
import { useCatalogVisible } from "./catalog-visibility";
import { WorkspaceCodeViewer } from "../../workspace/ui/WorkspaceViewer";
import { WorkspaceCollectionSearch } from "../../workspace/dock/WorkspaceCollectionSearch";
import { ArrowDownWideNarrow, Code2, ListFilter, Plus } from "lucide-react";
import { useAppToast } from "../../../app/AppToastContext";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { authoredDatasetCatalogKey } from "./authored-dataset-catalog";
import { useProjectResourceLink } from "../../../hooks/useProjectResourceLink";
import { WorkspaceActionButton } from "../../workspace/ui/WorkspaceFrame";
import { WorkspaceSourceContext } from "../../workspace-diff/workspace-source-context";
import { ErrorToast } from "../../common/ErrorToast";
import { UnifiedGraderCollection, type HostedGrader, type HostedGraderCatalog } from "./UnifiedGraderCollection";
import { DropdownSelect } from "../../DropdownSelect";
import { GraderVersionsTable, GraderUsageTable } from "./GraderAssociationTables";
import { EvaluationCard } from "./EvaluationPresentation";
import { GraderStarterChoices, type GraderStarter } from "./GraderStarterChoices";
import { useWorkspaceResourceName } from "./WorkspacePanel";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GraderVersionsPageSchema, GraderUsagePageSchema } from "openpond-sdk/learning";
import type { z } from "zod";
import { WorkspacePanel } from "./WorkspacePanel";
import { useContext, useEffect, useRef, useState } from "react";
import { type AuthoringDraft, type RewardRelease, learningRef, verifyLearningTextAsset } from "openpond-sdk/learning";
import { useWorkspaceLearningClient } from "./useWorkspaceLearningClient";
import { useLearningResource } from "../learning/useLearningResources";
import { RewardEditor, type GraderModelChoice } from "../learning/RewardEditor";
import { RewardCheckHistory } from "../learning/RewardCheckHistory";
import { AuthoringDraftList } from "../learning/AuthoringDraftList";
import { AuthoringDraftEditor } from "../learning/AuthoringDraftEditor";
import type { DraftEditorHandle } from "../useDraftNavigation";
import type { Inventory, WorkspaceApi } from "./workspace-api";
import type { ModelsRoute } from "../models-route";
import { desktopRouteFromLocation } from "../lab-primary-tab-state";
export function HostedGradersPage({ api, inventory, route, navigate }: {
  api: WorkspaceApi; inventory?: Inventory | null; route: ModelsRoute; navigate: (route: ModelsRoute) => void;
}) {
  const scope = useProjectLearningScope();
  const { owner } = useProjectMemberships();
  const visible = useCatalogVisible();
  const linkProjectResource = useProjectResourceLink();
  const client = useWorkspaceLearningClient(api);
  const toast = useAppToast();
  const sourceContext = useContext(WorkspaceSourceContext);
  const openSource = sourceContext?.open;
  function selectHostedSource(reward: HostedGrader["reward"] | undefined) {
    if (!client || !reward || reward.implementation.kind !== "custom_verifier") {
      sourceContext?.request(null);
      return;
    }
    sourceContext?.request({
      matchesSelection: () => {
        const active = desktopRouteFromLocation(window.location);
        return active?.kind === "models" && active.route.page === "graders" &&
          active.route.resourceId === reward.id && active.route.revision === reward.revision &&
          active.route.contentHash === reward.contentHash;
      },
      read: async signal => {
        const release = await client.get("reward", reward.id, reward.revision, { signal });
        if (release.contentHash !== reward.contentHash || release.implementation.kind !== "custom_verifier")
          throw new Error("Grader source differs from the selected release.");
        const reference = release.implementation.verifierRef;
        const asset = await client.get("asset", reference.id, 1, { signal });
        return { kind: "hosted-grader", owner: reward.id, revision: `${reward.revision}:${reward.contentHash}`,
          path: reference.path, content: verifyLearningTextAsset(asset, reference) };
      },
    });
  }
  const latestRoute = useRef(route);
  latestRoute.current = route;
  const sourceSequence = useRef(0);
  useEffect(() => () => { sourceSequence.current++; }, []);
  async function showVerifier(reward: RewardRelease) {
    const request = ++sourceSequence.current;
    if (!openSource || !client || reward.implementation.kind !== "custom_verifier") return;
    const origin = { ...latestRoute.current, revision: reward.revision, contentHash: reward.contentHash };
    const reference = reward.implementation.verifierRef;
    try {
      const asset = await client.get("asset", reference.id, 1);
      const target = latestRoute.current;
      if (sourceSequence.current !== request || target.resourceId !== reward.id ||
        (target.revision != null && target.revision !== reward.revision) ||
        (target.contentHash != null && target.contentHash !== reward.contentHash)) return;
      openSource({ kind: "hosted-grader", owner: reward.id, revision: `${reward.revision}:${reward.contentHash}`,
        path: reference.path, content: verifyLearningTextAsset(asset, reference) }, { kind: "models", route: origin });
    } catch (error) {
      if (sourceSequence.current === request && latestRoute.current.resourceId === reward.id)
        toast?.(error instanceof Error ? error.message : "The exact grader source could not be opened.", "error");
    }
  }
  const queries = useQueryClient();
  const refresh = () => { void queries.invalidateQueries({ queryKey: ["evaluation-workspace", api.key] }); };
  const selected = useLearningResource(client, "reward", route.resourceId, route.revision);
  const [starter, setStarter] = useState<GraderStarter | null>(null);
  const [editing, setEditing] = useState<RewardRelease | "new" | null>(null);
  const [resuming, setResuming] = useState<AuthoringDraft | null>(null);
  const closeRef = useRef<DraftEditorHandle>(null);
  const [beforeRevision, setBeforeRevision] = useState<number | undefined>();
  const [usageAfter, setUsageAfter] = useState<string | undefined>();
  const [section, setSection] = useState<"projects" | "datasets" | "runs">("datasets");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState("recent");
  const catalogView = !route.resourceId;
  const tab = route.detailTab ?? "overview";
  const graderModels = useQuery({ queryKey: ["evaluation-workspace", api.key, "graderModels"], enabled: Boolean(editing || resuming), queryFn: ({ signal }) => api.request<{ models: GraderModelChoice[] }>("graderModels", undefined, signal) });
  const catalog = useInfiniteQuery({
    queryKey: ["evaluation-workspace", api.key, "graderCatalog", route.query, kind, sort, route.after, "catalogSnapshot"],
    enabled: visible && catalogView,
    structuralSharing: false,
    staleTime: 15_000,
    initialPageParam: route.after ?? undefined,
    queryFn: ({ signal, pageParam }) => api.readCatalog<HostedGraderCatalog>(
      "graderCatalog", { search: route.query, kind, sort: sort === "recent" ? "name" : sort, ...(pageParam ? { after: pageParam } : {}) }, signal),
    getNextPageParam: (page, _pages, _cursor, seen) =>
      page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : undefined,
  });
  const versions = useQuery({ queryKey: ["evaluation-workspace", api.key, "graderVersions", route.resourceId, beforeRevision], enabled: !catalogView && tab === "versions", queryFn: ({ signal }) => api.request<z.infer<typeof GraderVersionsPageSchema>>("graderVersions", { id: route.resourceId, ...(beforeRevision === undefined ? {} : { beforeRevision }) }, signal) });
  const usage = useQuery({ queryKey: ["evaluation-workspace", api.key, "graderUsage", route.resourceId, section, usageAfter], enabled: !catalogView && tab === "usage", queryFn: ({ signal }) => api.request<z.infer<typeof GraderUsagePageSchema>>("graderUsage", { id: route.resourceId, query: { section, ...(usageAfter ? { after: usageAfter } : {}) } }, signal) });
  const visibleUsage = (usage.data?.items ?? []).filter(item => !scope.projectKey ||
    (section === "runs" && scope.allows("benchmark", "hosted", item.id)) ||
    (section === "datasets" && scope.allows("dataset", "hosted", item.id, "revision" in item ? item.revision : undefined)));
  const pinError = selected.resource && route.contentHash && selected.resource.contentHash !== route.contentHash ? "Grader differs from its pinned release." : null;
  const entry = pinError ? null : selected.resource;
  async function openSavedGrader(id: string, revision?: number, contentHash?: string) {
    setEditing(null); setResuming(null); refresh();
    if (id === entry?.id || await linkProjectResource({ kind: "grader", location: "hosted", id }))
      navigate({ ...route, resourceId: id, revision, contentHash, detailTab: "overview" });
  }
  function openEditor() {
    setStarter(null);
    setEditing(entry ?? "new");
  }
  function closeEditor() {
    if (closeRef.current) closeRef.current.requestClose();
    else {
      setEditing(null);
      setResuming(null);
    }
  }
  const editorTitle = resuming ? "Resume grader draft" : entry ? "Publish grader update" : "Create grader";
  useWorkspaceResourceName(entry?.name ?? (selected.error ? "Unavailable grader" : null));
  return <>
    <header className={`evaluation-workspace-header${catalogView ? " workspace-collection-toolbar" : ""}`}>
      <h1>{entry?.name ?? "Graders"}</h1>
      {catalogView ? <>
        <WorkspaceActionButton label="New grader" icon={<Plus size={16} />} action={openEditor} />
        <WorkspaceCollectionSearch label="Search graders" value={route.query} onChange={query => navigate({ ...route, query, after: null })} />
        <DropdownSelect compact floating topLayer floatingMenuWidth={210} label="Grader type" icon={<ListFilter size={14} aria-hidden />}
          value={kind} onChange={value => { setKind(value); navigate({ ...route, after: null }); }} options={[
            { value: "", label: "All types" },
            ...[["model_judge", "LLM judge"], ["custom_verifier", "JavaScript verifier"], ["state", "Exact fields"], ["content", "Text answer"], ["schema", "Output schema"], ["artifact", "Artifact reference"], ["runtime_event", "Runtime events"], ["human", "Human review"], ["learned_model", "Learned reward model"]]
              .map(([value, label]) => ({ value: value!, label: label! })),
          ]} />
        <DropdownSelect compact floating topLayer floatingMenuWidth={160} label="Sort graders" icon={<ArrowDownWideNarrow size={14} aria-hidden />}
          value={sort} onChange={value => { setSort(value); navigate({ ...route, after: null }); }}
          options={[{ value: "recent", label: "Recent activity" }, ...["name", "type", "version", "projects", "datasets", "runs"]
            .map(value => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }))]} />
        <CatalogRefreshButton label="graders" snapshots={[catalogStatus(catalog.data?.pages[0])]}
          fetching={catalog.isFetching} error={catalog.isError} onRefresh={() => {
            void queries.invalidateQueries({ queryKey: authoredDatasetCatalogKey(owner, scope.projectKey), exact: true });
            api.refreshCatalog("graderCatalog");
            void catalog.refetch();
          }} />
      </> : entry ? <>
        {openSource && entry.implementation.kind === "custom_verifier" ?
          <WorkspaceActionButton label="Open grader source" icon={<Code2 />} action={() => void showVerifier(entry)} /> : null}
        <button className="training-button" onClick={openEditor}>Publish update</button>
      </> : null}
    </header>
    {graderModels.error && (editing || resuming) ? <ErrorToast error={graderModels.error} /> : null}
    {(selected.error ?? pinError) ? <ErrorToast error={selected.error ?? pinError} /> : null}

    {entry ? <><nav className="evaluation-workspace-tabs" aria-label="Grader tabs">{["overview", "checks", "usage", "versions"].map(value => <button key={value} aria-selected={tab === value} onClick={() => navigate({ ...route, detailTab: value })}>{value[0]!.toUpperCase() + value.slice(1)}</button>)}</nav>
      {tab === "checks" ? <RewardCheckHistory client={client} targetId={entry.id} draft={null} unchanged={false} busy={false} published={learningRef(entry)} readOnly /> : tab === "versions" ? <><GraderVersionsTable items={versions.data?.items ?? []} loading={versions.isPending} error={versions.error?.message} retry={()=>void versions.refetch()} onSelect={item=>navigate({...route,revision:item.revision,contentHash:item.contentHash,detailTab:"overview"})}/>{beforeRevision ? <button onClick={() => setBeforeRevision(undefined)}>Newest versions</button> : null}{versions.data?.nextRevision ? <button onClick={() => setBeforeRevision(versions.data!.nextRevision!)}>Older versions</button> : null}</> : tab === "usage" ? <><DropdownSelect label="Grader usage" value={section} onChange={value => { setSection(value as typeof section); setUsageAfter(undefined); }} options={["projects","datasets","runs"].map(value=>({value,label:value[0]!.toUpperCase()+value.slice(1)}))} /><GraderUsageTable items={visibleUsage} loading={usage.isPending} error={usage.error?.message} retry={()=>void usage.refetch()}/>{usageAfter ? <button onClick={() => setUsageAfter(undefined)}>First usage page</button> : null}{usage.data?.nextCursor ? <button onClick={() => setUsageAfter(usage.data!.nextCursor!)}>More usage</button> : null}</> : <><EvaluationCard title="Grader release"><dl className="evaluation-workspace-meta"><dt>Release</dt><dd>{entry.id}, Revision {entry.revision}</dd><dt>Feedback</dt><dd>{entry.feedbackKey}</dd><dt>Version</dt><dd>{entry.revision}</dd><dt>Content hash</dt><dd>{entry.contentHash}</dd></dl></EvaluationCard><WorkspaceCodeViewer title="Implementation metadata" source={JSON.stringify(entry.implementation, null, 2)} /></>}
    </> : catalogView ? <>{catalog.error ? <ErrorToast error={catalog.error} /> : null}<UnifiedGraderCollection api={api} inventory={inventory} route={route} navigate={navigate} items={collectionRows(catalogAccessDenied(catalog.error ?? catalog.failureReason) ? undefined : catalog.data?.pages, page => page.items, row => row.reward.id)}
      nextPage={<CollectionNextPage query={catalog} label="graders" />}
      loading={catalog.isPending} error={catalog.error?.message} retry={() => void catalog.refetch()} kind={kind} sort={sort}
      onSelectHosted={selectHostedSource} /></> : !selected.error && !pinError ? <p role="status">Loading grader…</p> : null}
    {!route.resourceId ? <AuthoringDraftList client={client} targetKind="reward" onResume={setResuming} allows={draft => scope.allows("grader", "hosted", draft.targetId)} /> : null}
    {editing || resuming ? <WorkspacePanel dialog label={editorTitle} onRequestClose={closeEditor}>
      <header><h2>{editorTitle}</h2><button type="button" onClick={closeEditor}>Close editor</button></header>
      {resuming ? <AuthoringDraftEditor embedded hosted models={graderModels.data?.models ?? []} closeRef={closeRef} client={client} draft={resuming} onClose={() => setResuming(null)} onPublished={openSavedGrader} />
        : editing === "new" && !starter ? <GraderStarterChoices onSelect={setStarter} />
        : <RewardEditor embedded hosted models={graderModels.data?.models ?? []} initialFields={starter ?? undefined} closeRef={closeRef} allowedKinds={["custom_verifier", "state", "content", "schema", "artifact", "runtime_event", "model_judge", "human"]} client={client} reward={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDraftSaved={draft => { if (editing === "new") void linkProjectResource({ kind: "grader", location: "hosted", id: draft.targetId }); }} onSaved={reward => openSavedGrader(reward.id, reward.revision, reward.contentHash)} />}
    </WorkspacePanel> : null}
  </>;
}
