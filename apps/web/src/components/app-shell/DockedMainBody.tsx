import { useContext, type ReactNode } from "react";
import { ResultsLogOwner } from "../labs/workspace/logs/WorkspaceLogs";
import { ReportWorkspaceInspection } from "../labs/workspace/workspace-relations";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import type { WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";

export function DockedMainBody({
  tool,
  chrome,
  children,
}: {
  tool: WorkspaceToolId;
  chrome: boolean;
  children: ReactNode;
}) {
  const reportInspection = useContext(ReportWorkspaceInspection);
  return (
    <WorkspaceDockBody tool={tool}>
      <ReportWorkspaceInspection.Provider value={chrome ? reportInspection : null}>
        <WorkspaceFrame
          as="main"
          panel={tool}
          tabIndex={-1}
          className="main-pane workspace-main-pane page-active"
        >
          <ResultsLogOwner.Provider value={tool === "results"}>{children}</ResultsLogOwner.Provider>
        </WorkspaceFrame>
      </ReportWorkspaceInspection.Provider>
    </WorkspaceDockBody>
  );
}
