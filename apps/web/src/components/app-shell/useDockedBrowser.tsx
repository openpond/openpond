import { Suspense, useCallback, useRef, useState } from "react";
import type {
  HtmlVisualReference,
  HtmlVisualResourceSelection,
} from "@openpond/contracts/html-visuals";
import { SendTurnRequestSchema } from "@openpond/contracts/requests";
import { chatResourceRequest } from "../../api/chat-resource-api";
import { sessionApi } from "../../api/session-api";
import { useBrowserRevealRequests } from "../../hooks/useBrowserRevealRequests";
import { useBrowserSidebar } from "../../hooks/useBrowserSidebar";
import type { ChatResourceFocus } from "../../hooks/useChatResourceFocus";
import { useHtmlVisualTabs } from "../../hooks/useHtmlVisualTabs";
import { openBrowserLink } from "../../lib/browser-sidebar-links";
import { BrowserTabButtons } from "../browser/BrowserTabs";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { BrowserSidebar } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

export function useDockedBrowser(
  pane: MainPaneProps,
  accountTeamScopeKey: string,
  workspaceHidden?: boolean,
) {
  const {
    browserConversationId,
    connection,
    selectedSessionId,
    rightChatPanels,
    trainingSessions,
    view,
    onOpenSession,
    onShowBrowserPanel,
    showToast,
  } = pane;
  const dock = useWorkspaceDock();
  const htmlVisualTabs = useHtmlVisualTabs(browserConversationId, false);
  const sidebarBrowser = useBrowserSidebar(browserConversationId);
  const sideConversationIds = useRef(new Set<string>());
  sideConversationIds.current = new Set(
    rightChatPanels.map((panel) => panel.sessionId ?? `side-chat:${panel.id}`),
  );
  const [sideBrowser, setSideBrowser] = useState<{ primary: string; side: string } | null>(null);
  const dockBrowserConversationId =
    sideBrowser?.primary === browserConversationId &&
    sideConversationIds.current.has(sideBrowser.side)
      ? sideBrowser.side
      : browserConversationId;
  const browserSidePanel =
    dockBrowserConversationId === browserConversationId
      ? null
      : rightChatPanels.find(
          (panel) => (panel.sessionId ?? `side-chat:${panel.id}`) === dockBrowserConversationId,
        );
  useBrowserRevealRequests({
    owner: accountTeamScopeKey,
    browserConversationId,
    sessions: trainingSessions,
    foreground: !workspaceHidden && view === "chat" && dock.isVisible("chat"),
    available: !workspaceHidden,
    visualOpen: Boolean(htmlVisualTabs.activeId),
    onOpenSession,
    showToast,
    onShowBrowserPanel: () => {
      setSideBrowser(null);
      htmlVisualTabs.showBrowser();
      dock.reveal("browser");
    },
  });
  const handleOpenBrowserLink = useCallback(
    (href: string, options?: { explicitFile?: boolean; newTab?: boolean }) => {
      void openBrowserLink({
        conversationId: browserConversationId,
        href,
        explicitFile: options?.explicitFile,
        newTab: options?.newTab,
      })
        .then((opened) => {
          if (opened && window.openpond?.browser) {
            setSideBrowser(null);
            htmlVisualTabs.showBrowser();
            onShowBrowserPanel();
          }
        })
        .catch((error) =>
          showToast(error instanceof Error ? error.message : "Could not open browser.", "error"),
        );
    },
    [browserConversationId, htmlVisualTabs.showBrowser, onShowBrowserPanel, showToast],
  );
  const openHtmlVisual = useCallback(
    (visual: HtmlVisualReference) => {
      setSideBrowser(null);
      htmlVisualTabs.open(visual);
      onShowBrowserPanel();
    },
    [htmlVisualTabs.open, onShowBrowserPanel],
  );
  const selectHtmlResource = useCallback(
    async (
      visual: HtmlVisualReference,
      resource: HtmlVisualResourceSelection,
      operationId: string,
    ) => {
      if (!connection || visual.sessionId !== selectedSessionId)
        throw new Error("Open the originating conversation to select this resource.");
      const context = await chatResourceRequest<{ focus: ChatResourceFocus }>(
        connection,
        "dataset",
        { action: "context", payload: { sessionId: visual.sessionId } },
      );
      const focus = await chatResourceRequest<ChatResourceFocus>(connection, "dataset", {
        action: "set_focus",
        payload: {
          sessionId: visual.sessionId,
          kind: resource.kind,
          id: resource.id,
          ...(resource.revision ? { revision: resource.revision } : {}),
          operationId,
          visualPublicationId: visual.publicationId,
          expectedSelectionVersion: context.focus.scopeContext?.selectionVersion,
        },
      });
      const selected = resource.kind === "dataset" ? focus.dataset : focus.experiment;
      if (!selected) throw new Error("Selected resource is unavailable.");
      const message = `Selected ${resource.kind}: ${selected.name}${resource.kind === "dataset" ? ` V${selected.revision}` : ""}.`;
      await sessionApi.queueTaskInput(
        connection,
        visual.sessionId,
        SendTurnRequestSchema.parse({
          prompt: message,
          metadata: {
            chatExperimentScopeId: focus.scopeContext?.activeScopeId,
            chatExperimentSelectionVersion: focus.scopeContext?.selectionVersion,
            chatResourceFocus: { dataset: focus.dataset, experiment: focus.experiment },
            resourceSelection: {
              kind: resource.kind,
              id: selected.id,
              revision: selected.revision,
              visualPublicationId: visual.publicationId,
            },
          },
        }),
        operationId,
      );
      window.dispatchEvent(
        new CustomEvent("openpond-resource-focus-changed", {
          detail: { sessionId: visual.sessionId },
        }),
      );
      return message;
    },
    [connection, selectedSessionId],
  );
  const browserPanel = dock.visited("browser") ? (
    <BrowserSidebar
      conversationId={dockBrowserConversationId}
      connection={connection}
      visualTabs={browserSidePanel ? undefined : htmlVisualTabs}
      sideChat={
        browserSidePanel
          ? { title: browserSidePanel.title, onFollowPrimary: () => setSideBrowser(null) }
          : undefined
      }
      active={!workspaceHidden && dock.isVisible("browser") && !dock.drag}
      onHide={() => dock.close("browser")}
      onToggleExpanded={() => dock.toggleFocus("browser")}
      expanded={dock.focused}
      onResizeStart={ignoreDockCallback}
    />
  ) : null;
  const hasSideConversation = (conversationId: string) =>
    sideConversationIds.current.has(conversationId);
  function showSideBrowser(conversationId: string) {
    if (!hasSideConversation(conversationId)) return;
    setSideBrowser({ primary: browserConversationId, side: conversationId });
    onShowBrowserPanel();
  }
  const tabs = (
    <BrowserTabButtons
      tabs={sidebarBrowser.state.tabs}
      activeTabId={null}
      onSelectTab={(id) => {
        void sidebarBrowser.selectTab(id);
        htmlVisualTabs.showBrowser();
        onShowBrowserPanel();
      }}
      onCloseTab={(id) => void sidebarBrowser.closeTab(id)}
    />
  );
  return {
    pane: (
      <WorkspaceDockBody tool="browser">
        <Suspense fallback={null}>{browserPanel}</Suspense>
      </WorkspaceDockBody>
    ),
    tabs,
    openHtmlVisual,
    selectHtmlResource,
    handleOpenBrowserLink,
    hasSideConversation,
    showSideBrowser,
  };
}

function ignoreDockCallback() {}
