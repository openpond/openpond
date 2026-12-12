import { Suspense, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Plus } from "lucide-react";
import type { Session } from "@openpond/contracts";
import { ChatContextAccountScope } from "../../hooks/useChatContextSelection";
import { useChatCompletionActivity } from "../../hooks/useChatCompletionActivity";
import { ApprovalRequestCard } from "../chat/ApprovalRequestCard";
import { ChatFileResolutionDialog } from "../chat/ChatFileResolutionDialog";
import { ConversationSurface } from "../chat/ConversationSurface";
import { DraftBoundComposer, type DraftBoundComposerProps } from "../chat/DraftBoundComposer";
import { ModelTrainingStarterCards } from "../chat/ModelTrainingStarterCards";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { WorkspaceActionButton, WorkspaceCommandMenu, WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { WorkspaceDockHeaderContext, useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import { WorkspaceSyncButton, mainPaneViewClass } from "./MainPaneControls";
import type { useChatTabs } from "./useChatTabs";
import { ChatHistoryPicker } from "./ChatHistoryPicker";
import { TrainingCreationPanel } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

type Props = {
  session: Session | null;
  sessionId: string | null;
  onOpenSession: MainPaneProps["onOpenSession"];
  chatTabs: ReturnType<typeof useChatTabs>;
  historySessions?: readonly Session[];
  runningChats: readonly Pick<Session, "id" | "title">[];
  focusRequestId: number;
  ponderMode: boolean;
  ponder: ReactNode;
  conversation: Pick<ComponentProps<typeof ConversationSurface>, "scroll" | "thread">;
  composer: Omit<DraftBoundComposerProps, "mode" | "focusRequestId" | "autoFocus"> &
    Required<Pick<DraftBoundComposerProps, "submissionScopeKey" | "getCurrentSubmissionScopeKey">>;
  fileResolution: ComponentProps<typeof ChatFileResolutionDialog> | null;
  creation: ComponentProps<typeof TrainingCreationPanel> | null;
  approval: ComponentProps<typeof ApprovalRequestCard>;
  trainingHandoff: ReactNode;
  start: {
    message: string;
    sync: ComponentProps<typeof WorkspaceSyncButton> | null;
    resourceKind: ComponentProps<typeof ModelTrainingStarterCards>["resourceKind"];
    onOpenModel: ComponentProps<typeof ModelTrainingStarterCards>["onOpenModel"];
  };
};

export function MainConversationPane({
  session,
  sessionId,
  onOpenSession,
  chatTabs,
  historySessions,
  runningChats,
  focusRequestId,
  ponderMode,
  ponder,
  conversation,
  composer,
  fileResolution,
  creation,
  approval,
  trainingHandoff,
  start,
}: Props) {
  const [starterFocusVersion, setStarterFocusVersion] = useState(0);
  const approvalControls = (
    <>
      {trainingHandoff}
      <ApprovalRequestCard {...approval} />
    </>
  );
  const { showChatThread } = conversation.scroll;
  return (
    <WorkspaceDockBody tool="chat">
      <ChatActions
        ponderMode={ponderMode}
        runningChats={runningChats}
        historySessions={historySessions}
        sessionId={sessionId}
        onOpenSession={onOpenSession}
      />
      {!ponderMode && chatTabs.tabs.length > 1 && (
        <WorkspaceTabs label="Chat tabs" className="chat-tabs" value={chatTabs.selected}
          onSelect={chatTabs.select} onClose={chatTabs.close}
          tabs={chatTabs.tabs.map(tab => ({
            value: tab.value, label: tab.label, closable: true,
            title: tab.running ? `${tab.label} (running)` : tab.label,
            icon: tab.running ? <span className="chat-picker-running-dot" /> : undefined,
          }))} />
      )}
      <WorkspaceFrame
        as="main"
        panel="chat"
        tabIndex={-1}
        data-thread-session={ponderMode ? undefined : (sessionId ?? undefined)}
        className={`main-pane workspace-main-pane ${mainPaneViewClass("chat", showChatThread)}`}
      >
        {fileResolution && <ChatFileResolutionDialog {...fileResolution} />}
        {ponder ??
          (showChatThread ? (
            <ConversationSurface
              {...conversation}
              hasApproval={Boolean(approval.approval)}
              composerPrefix={
                <>
                  {creation && (
                    <Suspense fallback={null}>
                      <TrainingCreationPanel {...creation} compact />
                    </Suspense>
                  )}
                  {approvalControls}
                </>
              }
              composer={
                <DraftBoundComposer
                  {...composer}
                  mode="dock"
                  focusRequestId={focusRequestId}
                  readOnlyReason={
                    typeof session?.metadata?.nativeReadOnlyReason === "string"
                      ? session.metadata.nativeReadOnlyReason
                      : null
                  }
                  readOnlySession={session}
                  onOpenNativeParent={onOpenSession}
                />
              }
            />
          ) : (
            <section className="start-panel">
              <div className="start-panel-content">
                <div className="start-welcome">
                  <h1>{start.message}</h1>
                  {start.sync && <WorkspaceSyncButton {...start.sync} />}
                </div>
                <ModelTrainingStarterCards
                  draftStore={composer.draftStore}
                  scopeKey={composer.draftStore.getScopeKey()}
                  submissionScopeKey={composer.submissionScopeKey}
                  getCurrentSubmissionScopeKey={composer.getCurrentSubmissionScopeKey}
                  disabled={composer.running}
                  resourceKind={start.resourceKind}
                  onOpenModel={start.onOpenModel}
                  onFocus={() => setStarterFocusVersion((current) => current + 1)}
                />
              </div>
              <div className="composer-stack start">
                {approvalControls}
                <DraftBoundComposer
                  {...composer}
                  mode="start"
                  autoFocus
                  focusRequestId={focusRequestId + starterFocusVersion}
                />
              </div>
            </section>
          ))}
      </WorkspaceFrame>
    </WorkspaceDockBody>
  );
}

function ChatActions({
  ponderMode, runningChats, historySessions, sessionId, onOpenSession,
}: Pick<Props, "ponderMode" | "runningChats" | "historySessions" | "sessionId" | "onOpenSession">) {
  const header = useContext(WorkspaceDockHeaderContext);
  const dock = useWorkspaceDock();
  const commands = useWorkspaceCommands();
  const owner = useContext(ChatContextAccountScope);
  const { finished, runningIds } = useChatCompletionActivity(owner, runningChats, dock.isActive("chat") ? sessionId : null);
  const chats = [...runningChats, ...finished];
  if (!header) return null;
  return createPortal(<>
    {chats.length > 0 && commands && <WorkspaceCommandMenu
      label="Chat activity"
      displayLabel={String(chats.length)}
      triggerClassName={`chat-running-menu${runningChats.length ? " workspace-activity-count" : ""}`}
      actions={chats.map(({ id, title }) => ({
        id,
        label: title,
        description: runningIds.has(id) ? "Running" : "Finished",
        action: () => void commands.open({ kind: "route", route: { kind: "chat", sessionId: id } }),
      }))}
    />}
    {historySessions && <ChatHistoryPicker sessions={historySessions} selected={sessionId} runningIds={runningIds} onSelect={onOpenSession} />}
    {sessionId && !ponderMode && <WorkspaceActionButton label="Keep in tab and start new chat"
      icon={<ArrowUp />} action={dock.onNewChat} />}
    <WorkspaceCommandMenu label="Add chat" icon={<Plus size={16} aria-hidden />} actions={[
      { id: "new-chat", label: "New chat", action: dock.onNewChat },
      { id: "split-chat", label: "Split chat", action: () => void commands?.open({ kind: "beside" }) },
    ]} />
  </>, header);
}
