import { lazy, Suspense } from "react";
import { ChevronRight, CircleAlert, GitBranch, FileDiff, LoaderCircle, Plug } from "../icons";
import type { WorkspaceDiffSummary, WorkspaceState } from "@openpond/contracts";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { useConnectionStatus } from "../../hooks/useConnectionStatus";
import type { SidebarProps } from "../sidebar/Sidebar.types";
import { userAuthIdentity } from "./AccountMenu";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import { CatalogText } from "../labs/CatalogIndicators";
import "../../styles/navigation/status-bar.css";

const ProjectRunCosts = lazy(() => import("../labs/workspace/ProjectRunCosts"));

export type WorkspaceTrail = {
  workspace: string;
  project?: string;
  focus?: string | null;
};

export function WorkspaceStatusBar({ trail, sidebar, repository, diff, activitySlot, editorSlot, runningChats }: {
  activitySlot?: (node: HTMLSpanElement | null) => void;
  runningChats: number;
  editorSlot: (node: HTMLSpanElement | null) => void;
  trail: WorkspaceTrail;
  sidebar: SidebarProps;
  repository: WorkspaceState | null;
  diff: WorkspaceDiffSummary | null;
}) {
  const dock = useWorkspaceDock();
  const commands = useWorkspaceCommands();
  const connection = useConnectionStatus(sidebar.connection);
  const connected = Boolean(sidebar.connection && !connection.error);
  const account = userAuthIdentity(sidebar.account).label;
  const path = [account, trail.workspace, trail.project, trail.focus].filter((item): item is string => Boolean(item));
  const branch = repository?.currentBranch;
  const changed = diff?.filesChanged ?? repository?.changedFilesCount;
  const scope = useProjectLearningScope();
  const connectionLabel = connected ? "Connected to the OpenPond server" : "Disconnected from the OpenPond server";
  const localActivity = sidebar.modelProjects.flatMap(model => {
    if (!scope.allows("model", "local", model.id) && !scope.allows("model", "hosted", model.hostedProjectId)) return [];
    const activity = sidebar.modelTrainingActivityByProjectId[model.id];
    return activity ? [activity] : [];
  });
  function activityButtons(hostedJobs = new Map<string, boolean>()) {
    // A hosted job can also have a desktop model-run record. The live
    // project catalog owns its state when both records are present.
    const active = new Set<string>();
    for (const [id, running] of hostedJobs) if (running) active.add(`job:${id}`);
    let additionalRuns = 0;
    for (const activity of localActivity) {
      // Older desktop servers only identify the most recent active run.
      if (!activity.activeRunKeys) additionalRuns += Math.max(0, activity.activeRuns - 1);
      for (const key of activity.activeRunKeys ?? [activity.runKey]) {
        if (key.startsWith("job:") && hostedJobs.has(key.slice(4))) continue;
        active.add(key);
      }
    }
    const training = active.size + additionalRuns;
    return <>
      {runningChats > 0 && <button type="button" title="Open conversations" onClick={() => dock.open("conversations")}>
        <LoaderCircle size={13} aria-hidden />{runningChats} {runningChats === 1 ? "chat" : "chats"} running
      </button>}
      {training > 0 && <button type="button" title="Open active training in Results" onClick={() => dock.open("results")}>
        <LoaderCircle size={13} aria-hidden />{training} training {training === 1 ? "run" : "runs"}
      </button>}
    </>;
  }
  return <footer className="workspace-status-bar" aria-label="Workspace status">
    <div className="workspace-status-path">
      {path.map((name, index) => <span key={index}>
        {index > 0 && <ChevronRight size={12} aria-hidden />}
        <CatalogText compact label={name} />
      </span>)}
    </div>
    <div className="workspace-status-actions">
      <span className="workspace-editor-status" ref={editorSlot} hidden={!dock.isVisible("editor")} />
      <span ref={activitySlot} />
      {trail.project && sidebar.connection ? <Suspense fallback={activityButtons()}>
        <ProjectRunCosts connection={sidebar.connection} projectName={trail.project} renderActivity={activityButtons} />
      </Suspense> : activityButtons()}
      {(branch || Boolean(changed)) && <button type="button" className="workspace-status-git"
        title={["Open files", repository?.repoPath, branch].filter(Boolean).join(" / ")}
        onClick={() => { dock.setResume("files", { section: "files" }); void commands?.open({ kind: "tool", tool: "files" }); }}>
        {branch && <><GitBranch size={13} aria-hidden /><span>{branch}</span></>}
        {Boolean(changed) && <><FileDiff size={13} aria-hidden /><span>{changed} changed</span></>}
      </button>}
      <button type="button" data-disconnected={!connected || undefined}
        title={`${connectionLabel}. Open diagnostics`}
        aria-label={`${connectionLabel}. Open diagnostics`}
        onClick={() => void commands?.open({ kind: "route", route: { kind: "settings", section: "diagnostics" } })}>
        {connected ? <Plug size={13} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
        <span>{connected ? "Connected" : "Disconnected"}</span>
      </button>
    </div>
  </footer>;
}
