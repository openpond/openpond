import { WorkspaceCreditsControl, type WorkspaceCreditsScope } from "./WorkspaceCreditsControl";
import type {
  BootstrapPayload,
  LocalProject,
  OpenPondApp,
  WorkspaceDiffSummary,
  WorkspaceKind,
  WorkspaceState,
  WorkspaceToolRequest,
  WorkspaceToolResult,
} from "@openpond/contracts";
import { lazy, Suspense, type ReactNode } from "react";
import { DesktopNewMenu } from "../chat/DesktopNewMenu";
import { ArrowLeft, Search, Settings, SquareTerminal } from "../icons";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import type { ToolbarAction } from "../workspace/ui/WorkspaceFrame";
import { WindowControls } from "./WindowControls";
import { DesktopUpdateButton } from "./DesktopUpdateButton";
import type { CommitNextStep } from "../workspace/WorkspaceGitDialogs";
import type { ClientConnection } from "../../api";

const WorkspaceEnvironmentMenu = lazy(() =>
  import("../chat/WorkspaceEnvironmentMenu").then((module) => ({
    default: module.WorkspaceEnvironmentMenu,
  })),
);

export function AppTopBar({
  leading,
  people,
  scopeControls,
  accountScope,
  backAction,
  workspaceId,
  busy,
  workspaceState,
  workspaceKind,
  selectedApp,
  selectedProject,
  workspaceDiff,
  managedWorkspace,
  workspaceBusy,
  defaultTeamId,
  creditsScope,
  trainingActivity,
  hasRunningWork = false,
  showDiffControls,
  diffPanelOpen,
  terminalOpen,
  onToggleDiffPanel,
  onOpenSearch,
  onToggleTerminal,
  onRunTerminalCommand,
  onWorkspaceToolAction,
  onOpenCommitDialog,
  onWorkspaceBranchChange,
  onWorkspaceBranchCreate,
  connection,
  onBootstrap,
  onOpenSandboxWorkspace,
  platform,
  showWorkspaceControls = true,
}: {
  leading?: ReactNode;
  people?: ReactNode;
  scopeControls?: ReactNode;
  accountScope?: string;
  scopeActions?: ToolbarAction[];
  backAction?: { label: string; onSelect: () => void } | null;
  workspaceId: string | null;
  busy: boolean;
  workspaceState: WorkspaceState | null;
  workspaceKind: WorkspaceKind | null;
  selectedApp: OpenPondApp | null;
  selectedProject: LocalProject | null;
  workspaceDiff: WorkspaceDiffSummary | null;
  managedWorkspace: boolean;
  workspaceBusy: boolean;
  defaultTeamId?: string | null;
  creditsScope?: WorkspaceCreditsScope | null;
  trainingActivity?: ReactNode;
  hasRunningWork?: boolean;
  showDiffControls: boolean;
  diffPanelOpen: boolean;
  terminalOpen: boolean;
  onToggleDiffPanel: () => void;
  onOpenSearch: () => void;
  projectActions?: { addFolder: () => void; createCloud?: () => void; manage: () => void };
  onToggleTerminal: () => void;
  onRunTerminalCommand: (command: string) => void;
  onWorkspaceToolAction: (
    action: WorkspaceToolRequest["action"],
    args?: Record<string, unknown>,
  ) => Promise<WorkspaceToolResult | null>;
  onOpenCommitDialog: (nextStep?: CommitNextStep) => void;
  onWorkspaceBranchChange?: (branch: string) => void;
  onWorkspaceBranchCreate?: () => void;
  connection: ClientConnection | null;
  onBootstrap: (payload: BootstrapPayload) => void;
  onOpenSandboxWorkspace: (input: {
    sandboxId: string;
    name: string | null;
  }) => Promise<void> | void;
  platform?: string | null;
  showWorkspaceControls?: boolean;
}) {
  const commands = useWorkspaceCommands();

  return (
    <header className="app-titlebar">
      <div className="titlebar-left">
        {leading}
        {backAction ? (
          <button
            className="titlebar-icon"
            type="button"
            aria-label={backAction.label}
            title={backAction.label}
            onClick={backAction.onSelect}
          >
            <ArrowLeft size={16} />
          </button>
        ) : null}
        {scopeControls}
        {people}
      </div>
      <div className="titlebar-right">
          {trainingActivity}
          {connection && creditsScope ? <WorkspaceCreditsControl connection={connection} scope={creditsScope} /> : null}
          {showWorkspaceControls && (
            <div className="titlebar-actions">
              <Suspense fallback={null}>
                <WorkspaceEnvironmentMenu
                  mode="topbar"
                  busy={busy}
                  workspaceState={workspaceState}
                  workspaceId={workspaceId}
                  workspaceKind={workspaceKind}
                  selectedApp={selectedApp}
                  selectedProject={selectedProject}
                  workspaceBusy={workspaceBusy}
                  defaultTeamId={defaultTeamId}
                  accountScope={accountScope}
                  workspaceDiff={workspaceDiff}
                  managedWorkspace={managedWorkspace}
                  showDiffControls={showDiffControls}
                  diffPanelOpen={diffPanelOpen}
                  onToggleDiffPanel={onToggleDiffPanel}
                  onRunTerminalCommand={onRunTerminalCommand}
                  onWorkspaceToolAction={onWorkspaceToolAction}
                  onOpenCommitDialog={onOpenCommitDialog}
                  onWorkspaceBranchChange={onWorkspaceBranchChange}
                  onWorkspaceBranchCreate={onWorkspaceBranchCreate}
                  connection={connection}
                  onBootstrap={onBootstrap}
                  onOpenSandboxWorkspace={onOpenSandboxWorkspace}
                />
              </Suspense>
              <button
                type="button"
                className="titlebar-icon"
                title="Search chats and projects"
                aria-label="Search chats and projects"
                onClick={onOpenSearch}
              >
                <Search size={16} />
              </button>
              <button
                type="button"
                className={`titlebar-icon ${terminalOpen ? "active" : ""}`}
                title={`${terminalOpen ? "Hide" : "Show"} terminal`}
                aria-label={`${terminalOpen ? "Hide" : "Show"} terminal`}
                aria-pressed={terminalOpen}
                onClick={onToggleTerminal}
              >
                <SquareTerminal size={16} />
              </button>
            </div>
          )}
          <DesktopNewMenu />
          {commands && <button type="button" className="titlebar-icon" aria-label="Settings" title="Settings"
            onClick={() => void commands.open({ kind: "route", route: { kind: "settings", section: "account" } })}>
            <Settings size={16} />
          </button>}
          <DesktopUpdateButton hasRunningWork={hasRunningWork} />
          <WindowControls platform={platform} />
      </div>
    </header>
  );
}
