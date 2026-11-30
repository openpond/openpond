import { Suspense } from "react";
import { LabsView } from "../labs/LabsView";
import { navigateModelsRoute, type ModelsRoute } from "../labs/lab-primary-tab-state";
import { WorkspaceInventoryRoute } from "../labs/WorkspaceInventoryRoute";
import { AppTerminalPanel } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

export function BenchmarkCollectionPane({ pane, route }: { pane: MainPaneProps; route: ModelsRoute }) {
  const account = pane.bootstrap?.account ?? null;
  const workspaceKey = JSON.stringify([
    pane.connection?.serverUrl ?? null,
    pane.bootstrap?.profile.activeProfile ?? null,
    pane.resourceWorkspaceId,
    account?.apiBaseUrl ?? null,
    account?.activeProfile?.handle ?? null,
  ]);

  return <main tabIndex={-1} className={`main-pane page-active${pane.terminalOpen ? " terminal-open" : ""}`}>
    <LabsView>
      <WorkspaceInventoryRoute
        account={account}
        resourceSessions={pane.trainingSessions}
        onOpenResourceChat={pane.onOpenBenchmarkSetup}
        onOpenRunConversation={pane.onOpenRightChatForSession}
        onEvaluationSidebarControl={pane.onEvaluationSidebarControl}
        profileView={{ connection: pane.connection, onPayload: pane.onPayload, onToast: pane.showToast }}
        workspaceId={pane.resourceWorkspaceId}
        workspaceKey={workspaceKey}
        route={route}
        navigate={navigateModelsRoute}
        onResourceName={ignoreResourceName}
      />
    </LabsView>
    <Suspense fallback={null}>
      <AppTerminalPanel
        open={pane.terminalOpen}
        connection={pane.connection}
        scope={pane.terminalScope}
        tabs={pane.terminalTabs}
        onTabsChange={pane.onTerminalTabsChange}
        cwd={pane.terminalCwd}
        appId={pane.activeWorkspaceAppId}
        workspaceName={pane.workspaceName}
        queuedCommand={pane.pendingTerminalCommand}
        onClose={pane.onCloseTerminal}
      />
    </Suspense>
  </main>;
}

function ignoreResourceName() {}
