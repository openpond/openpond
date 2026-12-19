import { History } from "../icons";
import { ApiRequestError } from "../../api/api-client";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { DropdownSelect } from "../DropdownSelect";
import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { ErrorToast } from "../common/ErrorToast";
import { useEffect, useMemo, useRef, useState } from "react";
import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCatalogVisible } from "../labs/workspace/catalog-visibility";
import type { HumanReviewView } from "@openpond/evals/human-review";
import { WorkspacePanel, useWorkspaceActions, useWorkspaceResourceName } from "../labs/workspace/WorkspacePanel";
import { TaskShortcut } from "../team-chat/TeamTasks";
import { humanApi, inboxAccessDenied, inboxQueryScope, type HumanInboxContext } from "./api";
import { inboxRefreshInterval } from "./InboxControl";
import "./human-inbox.css";
import { HumanReviewInspector } from "./HumanReviewInspector";

export function InboxWorkspace({
  context, projects = [], selectedId, onSelection, projectId: controlledProject,
  onProjectChange, onProjectFilterOpenChange, projectFilterLoading, onConfigureExecution, onOpenExecution, onAccessDenied,
}: {
  context: HumanInboxContext;
  projects?: { id: string; name: string }[];
  selectedId?: string | null;
  onSelection?: (id: string | null) => void;
  projectId?: string | null;
  onProjectChange?: (id: string | null) => void;
  onProjectFilterOpenChange?: (open: boolean) => void;
  projectFilterLoading?: boolean;
  onConfigureExecution?: (record: HumanReviewView) => void;
  onOpenExecution?: (id: string) => void;
  onAccessDenied?: () => void;
}) {
  const [view, setView] = useState<"mine" | "team" | "approval">("mine");
  const [history, setHistory] = useState(false);
  const [localProject, setLocalProject] = useState("");
  const [selection, setSelection] = useState<{ key: string; id: string } | null>(null);
  const projectId = controlledProject === undefined ? localProject : controlledProject ?? "";
  const setProjectId = (id: string) => {
    setSelection(null);
    if (onProjectChange) onProjectChange(id || null);
    else setLocalProject(id);
  };
  const active = useCatalogVisible();
  const queryClient = useQueryClient();
  const { connection, scope: workspace, actorId, location } = context;
  const scope = useMemo(() => inboxQueryScope({ connection, scope: workspace, actorId, location }),
    [connection, workspace, actorId, location]);
  const key = JSON.stringify(scope);
  const priorScope = useRef(key);
  const request = { view, status: history ? "history" as const : "active" as const,
    ...(projectId ? { projectId } : {}), limit: 50 };
  const pageQuery = useInfiniteQuery({
    queryKey: [...scope, "list", view, history, projectId],
    enabled: active,
    staleTime: inboxRefreshInterval,
    retry: false,
    refetchInterval: active ? refreshInterval : false,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }): ReturnType<typeof humanApi.inbox> => {
      try {
        const page = await humanApi.inbox(context, { ...request, ...(pageParam ? { afterId: pageParam } : {}) }, signal);
        if (!projectId && !pageParam) queryClient.setQueryData([...scope, "count"], page.actionCount);
        return page;
      } catch (error) {
        if (!projectId && inboxAccessDenied(error)) queryClient.setQueryData([...scope, "count"], null);
        throw error;
      }
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const denied = inboxAccessDenied(pageQuery.error);
  const first = denied ? undefined : pageQuery.data?.pages[0];
  const items = denied ? [] : pageQuery.data?.pages.flatMap(page => page.items) ?? [];
  const localId = selection?.key === key ? selection.id : null;
  const reviewId = priorScope.current === key ? selectedId ?? localId : null;
  const detailKey = [...scope, "assignment", reviewId];
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: reviewId && !denied ? ({ signal }) => humanApi.get(context, reviewId, signal) : skipToken,
    enabled: active,
    staleTime: inboxRefreshInterval,
    retry: false,
    refetchInterval: active && reviewId && !denied ? ({ state }) =>
      assignmentUnavailable(state.error) ? false : inboxRefreshInterval : false,
  });
  const detailDenied = assignmentUnavailable(detail.error);
  const selected = denied || detailDenied ? null : detail.data ?? items.find(record => record.id === reviewId) ?? null;
  useWorkspaceResourceName("Inbox");
  useWorkspaceActions(selected ? [{ id: "human-review", label: "Assignment", onSelect: () => {} }] : []);

  useEffect(() => {
    if (priorScope.current === key) return;
    priorScope.current = key;
    setSelection(null);
    onSelection?.(null);
  }, [key, onSelection]);
  useEffect(() => {
    const changed = () => { void queryClient.invalidateQueries({ queryKey: scope }); };
    window.addEventListener("human-review-changed", changed);
    return () => window.removeEventListener("human-review-changed", changed);
  }, [scope, queryClient]);
  useEffect(() => {
    if (denied || detailDenied) onAccessDenied?.();
  }, [denied, detailDenied, onAccessDenied]);

  function select(id: string | null) {
    setSelection(id ? { key, id } : null);
    onSelection?.(id);
  }

  const filters = [
    { value: "mine", label: "My assignments" },
    { value: "team", label: "Team queue" },
    ...(first?.approvalAvailable ? [{ value: "approval", label: "Needs approval" }] : []),
  ];
  return <section className="human-inbox" aria-label="Inbox assignments">
    <div className="human-inbox-filters" role="group" aria-label="Assignment filters">
      <TaskShortcut/>
      <DropdownSelect label="Inbox view" compact floating topLayer value={view} options={filters}
        onChange={value => setView(value as typeof view)} />
      <DropdownSelect label="Project" compact floating topLayer searchable={projects.length > 8} value={projectId}
        options={[{ value: "", label: "All projects" },
          ...(projectId && !projects.some(project => project.id === projectId) ? [{ value: projectId, label: "Selected project" }] : []),
          ...projects.map(project => ({ value: project.id, label: project.name })),
          ...(projectFilterLoading ? [{ value: "loading", label: "Loading projects…", disabled: true }] : []),
        ]} onOpenChange={onProjectFilterOpenChange} onChange={setProjectId} />
      <WorkspaceActionButton label="Completion history" icon={<History size={15} />} active={history} action={() => setHistory(value => !value)} />
      {context.location === "local" ? <span className="human-inbox-scope">On this device</span> : null}
    </div>
    {!denied && reviewId && detail.isError && !selected ? <button type="button"
      className="training-button secondary human-inbox-more" disabled={detail.isFetching}
      onClick={() => void detail.refetch()}>Retry assignment details</button> : null}
    <ErrorToast error={active ? denied
      ? "This connection does not have permission to read assignments in this workspace."
      : (pageQuery.error ?? detail.error)?.message : null} />
    <div className="evaluation-table-scroll human-inbox-table" aria-busy={pageQuery.isLoading}>
      <table className="training-data-table">
        <TechnicalTableHead><tr><th>Assignment</th><th>Kind</th><th>Status</th><th>Updated</th></tr></TechnicalTableHead>
        <tbody>
          {items.map(record => <tr key={record.id} aria-selected={selected?.id === record.id}>
            <td><button className="training-text-button" type="button" onClick={() => select(record.id)}>{record.title}</button></td>
            <td>{record.kind.replaceAll("_", " ")}</td>
            <td>{record.status.replaceAll("_", " ")}</td>
            <td><time dateTime={record.updatedAt} title={record.updatedAt}>{new Date(record.updatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time></td>
          </tr>)}
          {items.length === 0 ? <tr><td colSpan={4}>{pageQuery.isError
            ? <button type="button" className="training-text-button" onClick={() => void pageQuery.refetch()}>Retry assignments</button>
            : <span role="status">{pageQuery.isPending ? "Loading assignments…" : "No assignments in this view."}</span>}</td></tr> : null}
        </tbody>
      </table>
    </div>
    {!denied && pageQuery.hasNextPage ? <button className="training-button secondary human-inbox-more" type="button" disabled={pageQuery.isFetching} onClick={() => void pageQuery.fetchNextPage()}>Load more</button> : null}
    {selected ? <WorkspacePanel action="human-review" label={selected.title} onRequestClose={() => select(null)}>
      <HumanReviewInspector key={`${key}:${selected.id}`} context={context} record={selected}
        onConfigureExecution={onConfigureExecution} onOpenExecution={onOpenExecution}
        onChanged={record => {
          void queryClient.cancelQueries({ queryKey: detailKey, exact: true });
          queryClient.setQueryData(detailKey, record);
        }} onClose={() => select(null)} />
    </WorkspacePanel> : null}
  </section>;
}

function refreshInterval({ state }: { state: { error: Error | null } }): number | false {
  return inboxAccessDenied(state.error) ? false : inboxRefreshInterval;
}

function assignmentUnavailable(error: unknown) {
  return inboxAccessDenied(error) || error instanceof ApiRequestError && error.status === 404;
}
