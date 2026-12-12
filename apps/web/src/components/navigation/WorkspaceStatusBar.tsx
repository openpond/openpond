import { ChevronRight, CircleAlert, GitBranch, FileDiff, LoaderCircle, Plug } from "lucide-react";
import type { WorkspaceDiffSummary, WorkspaceState } from "@openpond/contracts";
import { useConnectionStatus } from "../../hooks/useConnectionStatus";
import type { SidebarProps } from "../sidebar/Sidebar.types";
import { userAuthIdentity } from "./AccountMenu";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import { CatalogText } from "../labs/CatalogIndicators";
import "../../styles/navigation/status-bar.css";

export type WorkspaceTrail = {
  workspace: string;
  project?: string;
  focus?: string | null;
};

export function WorkspaceStatusBar({ trail, sidebar, repository, diff, editorSlot }: {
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
  const running = sidebar.runningSessionIds.size;
  return <footer className="workspace-status-bar" aria-label="Workspace status">
    <div className="workspace-status-path">
      {path.map((name, index) => <span key={index}>
        {index > 0 && <ChevronRight size={12} aria-hidden />}
        <CatalogText compact label={name} />
      </span>)}
    </div>
    <div className="workspace-status-actions">
      <span className="workspace-editor-status" ref={editorSlot} hidden={!dock.isVisible("editor")} />
      {running > 0 && <button type="button" title="Open conversations" onClick={() => dock.open("conversations")}>
        <LoaderCircle size={13} aria-hidden />{running} running
      </button>}
      {(branch || Boolean(changed)) && <button type="button" className="workspace-status-git"
        title={["Open files", repository?.repoPath, branch].filter(Boolean).join(" / ")}
        onClick={() => { dock.setResume("files", { section: "files" }); void commands?.open({ kind: "tool", tool: "files" }); }}>
        {branch && <><GitBranch size={13} aria-hidden /><span>{branch}</span></>}
        {Boolean(changed) && <><FileDiff size={13} aria-hidden /><span>{changed} changed</span></>}
      </button>}
      <button type="button" data-disconnected={!connected || undefined}
        title={connection.error ?? "Open connection diagnostics"}
        aria-label={`${connected ? "Connected" : "Disconnected"}. Open diagnostics`}
        onClick={() => void commands?.open({ kind: "route", route: { kind: "settings", section: "diagnostics" } })}>
        {connected ? <Plug size={13} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
        <span>{connected ? "Connected" : "Disconnected"}</span>
      </button>
    </div>
  </footer>;
}
