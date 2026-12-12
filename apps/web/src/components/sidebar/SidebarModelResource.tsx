import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TrainingNavigationResponse } from "@openpond/contracts";
import type { ClientConnection } from "../../api";
import { Boxes, ChevronDown, ChevronRight, RadioTower, RefreshCw } from "../icons";
import { BaseModelIcon } from "../labs/BaseModelIcon";
import { ModelServingDialog } from "../labs/ModelServingDialog";
import { useHostedModelManaging } from "../labs/HostedModelServingStatus";
import { LabStatusBadge } from "../labs/LabStatusBadge";
import { createWorkspaceApi } from "../labs/workspace/workspace-api";
import { WorkspaceActionMenu } from "../labs/workspace/WorkspaceActionMenu";
import { SidebarTaskProjectGroup } from "./SidebarTaskProjectGroup";
import "./sidebar-model-resource.css";

const HostedModelServingSetup = lazy(() =>
  import("../labs/HostedModelServingSetup").then(module => ({ default: module.HostedModelServingSetup })),
);

type SidebarModelControlsProps = {
  model: TrainingNavigationResponse["projects"][number];
  connection: ClientConnection | null;
  actorId: string | null;
  apiBaseUrl: string | null;
  activeTeamId: string | null;
  onOpenLearning(): void;
  onOpenVersions(): void;
};

export function SidebarModelResource({ model, activity, onOpen, onOpenRuns, onActivate, onToggle, selected, children, ...controls }: SidebarModelControlsProps & {
  activity?: TrainingNavigationResponse["activityByProjectId"][string];
  onOpen(): void;
  onOpenRuns(key: string | null): void;
  onToggle(expanded: boolean): void;
  onActivate(): void;
  selected: boolean;
  children: ReactNode;
}) {
  const { name, baseModelId } = model;
  const [expanded, setExpanded] = useState(false);
  const toggle = () => { setExpanded(!expanded); onToggle(!expanded); };
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const { workspace, serveLabel, openServe, dialog } = useSidebarModelServing({ model, ...controls });
  const { policy, reveal } = useSidebarLearningStatus(workspace, model);
  const learningLabel = policy ? (policy.enabled ? "Continual learning on" : "Continual learning paused") : "Continual learning";
  const gpu = activity?.activeRuns === 1 && activity.gpuType && activity.gpuCount
    ? `${activity.gpuCount} × ${activity.gpuType.replaceAll("_", " ")}` : null;
  return <><SidebarTaskProjectGroup label={name} groupKey={`model-${model.id}`} kind="project" selected={selected} showInlineCaret={false}
    expanded={expanded} onToggle={children ? toggle : undefined} onOpen={children ? undefined : onActivate}
    icon={<BaseModelIcon modelId={baseModelId} fallback={<Boxes size={15} />} />}
    onRevealActions={reveal}
    actions={<>
      {workspace && <button type="button" className={`sidebar-row-action${policy?.enabled ? " active" : ""}`}
        aria-label={learningLabel} title={learningLabel} onClick={controls.onOpenLearning}>
        <RefreshCw size={14} aria-hidden="true" />
      </button>}
      {children ? <button type="button" className="sidebar-row-action" aria-label={`${expanded ? "Collapse" : "Expand"} ${name} chats`}
        aria-expanded={expanded} onClick={toggle}><Chevron size={13} aria-hidden="true" /></button> : null}
      <SidebarModelServeButton label={serveLabel} name={name} onClick={openServe} />
      <WorkspaceActionMenu floating triggerClassName="sidebar-row-action" label={`Actions for ${name}`} actions={[
        { id: "serve", label: serveLabel, onSelect: openServe },
        { id: "details", label: "Open model details", onSelect: onOpen },
        { id: "runs", label: activity ? "Manage training run" : "View training runs",
          onSelect: () => onOpenRuns(activity?.activeRuns === 1 ? activity.runKey : null) },
      ]} />
    </>} status={activity ? <button type="button" className="sidebar-model-activity training-text-button"
      onClick={() => onOpenRuns(activity.activeRuns === 1 ? activity.runKey : null)}>
      <LabStatusBadge label={activity.activeRuns > 1 ? `${activity.activeRuns} active runs` : activity.label} value={activity.status} />
      {gpu ? <span>{gpu}</span> : null}
    </button> : null}>{children}</SidebarTaskProjectGroup>{dialog}</>;
}

function useSidebarModelServing({ model, connection, actorId, apiBaseUrl, activeTeamId, onOpenVersions }: SidebarModelControlsProps) {
  const { name, apiOrigin, teamId, hostedProjectId } = model;
  const [serving, setServing] = useState(false);
  const workspace = useMemo(() => {
    if (!connection || !apiBaseUrl || !apiOrigin || !actorId || !teamId || teamId !== activeTeamId || !hostedProjectId ||
      !URL.canParse(apiBaseUrl) || new URL(apiBaseUrl).origin !== apiOrigin) return null;
    return createWorkspaceApi(connection, { actorId, teamId, accountKey: apiOrigin, projectId: null });
  }, [connection, apiBaseUrl, apiOrigin, actorId, teamId, activeTeamId, hostedProjectId]);
  const serveLabel = useHostedModelManaging(workspace, hostedProjectId ?? "") ? "Manage" : "Serve";
  const close = () => setServing(false);
  const dialog = !serving ? null : workspace && hostedProjectId
    ? <Suspense fallback={null}>
        <HostedModelServingSetup api={workspace} modelId={hostedProjectId} name={name} onClose={close} />
      </Suspense>
    : <ModelServingDialog ariaLabel={`Serve ${name}`} onClose={close}>
        <h2>Serve {name}</h2>
        <p>Choose a saved version to review serving options.</p>
        <button type="button" className="training-button" onClick={() => { close(); onOpenVersions(); }}>View versions</button>
      </ModelServingDialog>;
  return { workspace, serveLabel, openServe: () => setServing(true), dialog };
}

function useSidebarLearningStatus(
  workspace: ReturnType<typeof createWorkspaceApi> | null,
  { id, profileId = "default" }: SidebarModelControlsProps["model"],
) {
  const client = useQueryClient();
  const status = queryOptions({
    queryKey: ["sidebar-model-learning", workspace?.key, profileId, id],
    queryFn: async () => {
      if (!workspace) return null;
      const { createHostedModelLearningApi } = await import("../../api/model-learning-api");
      return createHostedModelLearningApi(workspace.connection, id, profileId).status();
    },
    staleTime: 60_000,
    retry: false,
  });
  // Header actions are hidden until pointer entry or keyboard focus. Let Query
  // coalesce both events and reuse fresh results when a row is revisited.
  const { data: policy } = useQuery({ ...status, enabled: false });
  return { policy, reveal: workspace ? () => { void client.prefetchQuery(status); } : undefined };
}

function SidebarModelServeButton({ label, name, onClick }: { label: string; name: string; onClick(): void }) {
  return <button type="button" className="sidebar-row-action" aria-label={`${label} ${name}`} title={label} onClick={onClick}>
    <RadioTower size={15} aria-hidden="true" />
  </button>;
}
