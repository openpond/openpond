import { useContext, type ReactNode } from "react";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { ClearProjectChatScope } from "../labs/ProjectWorkspaceReference";
import { ResultsLogOwner } from "../labs/workspace/logs/WorkspaceLogs";
import { ReportWorkspaceInspection, type WorkspaceInspection } from "../labs/workspace/workspace-relations";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import type { WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";

export function DockedMainBody({
  tool,
  chrome,
  children,
  onInspect,
  clearChatScope,
}: {
  tool: WorkspaceToolId;
  chrome: boolean;
  children: ReactNode;
  onInspect?: (inspection: WorkspaceInspection) => void;
  clearChatScope?: () => void;
}) {
  const reportInspection = useContext(ReportWorkspaceInspection);
  const { inventoryBlock, recheckFolders } = useProjectMemberships();
  const projectInventoryBlocked = tool !== "team" && tool !== "agents" && inventoryBlock;
  return (
    <WorkspaceDockBody tool={tool}>
      <ReportWorkspaceInspection.Provider value={onInspect ?? (chrome ? reportInspection : null)}>
        <WorkspaceFrame
          as="main"
          panel={tool}
          tabIndex={-1}
          className="main-pane workspace-main-pane page-active"
        >
          {projectInventoryBlocked ? <div className="labs-table-empty">
            <p role="status">{projectInventoryBlocked === "pending" ? "Verifying project access…" : "Verify project access to continue."}</p>
            {projectInventoryBlocked === "unavailable" &&
              <button type="button" className="training-button secondary" onClick={recheckFolders}>Retry project</button>}
          </div> : <ClearProjectChatScope.Provider value={clearChatScope ?? null}>
            <ResultsLogOwner.Provider value={tool === "results"}>{children}</ResultsLogOwner.Provider>
          </ClearProjectChatScope.Provider>}
        </WorkspaceFrame>
      </ReportWorkspaceInspection.Provider>
    </WorkspaceDockBody>
  );
}
