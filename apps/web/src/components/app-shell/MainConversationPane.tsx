import { CollaborationHome } from "./CollaborationHome";
import { VoiceProviderContext } from "../../lib/voice-preferences";
import { lazy, Suspense, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Plus, ListChecks } from "../icons";
import { useTeamTasks } from "../team-chat/TeamTasks";
import type { Session } from "@openpond/contracts";
import { ChatContextAccountScope } from "../../hooks/useChatContextSelection";
import { useChatCompletionActivity } from "../../hooks/useChatCompletionActivity";
import type { ConversationStream } from "../chat/LiveConversationSurface";
import { DraftBoundComposer, type DraftBoundComposerProps } from "../chat/DraftBoundComposer";
import { ModelTrainingStarterCards } from "../chat/ModelTrainingStarterCards";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { WorkspaceCommandMenu, WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { WorkspaceDockHeaderContext, useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useWorkspaceCommands } from "../workspace/ui/workspace-commands";
import { WorkspaceSyncButton, mainPaneViewClass } from "./MainPaneControls";
import type { useChatTabs } from "./useChatTabs";
import { ChatHistoryPicker } from "./ChatHistoryPicker";
import { TrainingCreationPanel } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

const ApprovalRequestCard = lazy(() =>
  import("../chat/ApprovalRequestCard").then(module => ({ default: module.ApprovalRequestCard })),
);
const ChatFileResolutionDialog = lazy(() =>
  import("../chat/ChatFileResolutionDialog").then(module => ({ default: module.ChatFileResolutionDialog })),
);
const LiveConversationSurface = lazy(() =>
  import("../chat/LiveConversationSurface").then(module => ({ default: module.LiveConversationSurface })),
);

type Props = {
  stream: ConversationStream;
  session: Session | null;
  sessionId: string | null;
  onOpenSession: MainPaneProps["onOpenSession"];
  chatTabs: ReturnType<typeof useChatTabs>;
  historySessions?: readonly Session[];
  runningChats: readonly Pick<Session, "id" | "title">[];
  focusRequestId: number;
  ponderMode: boolean;
  ponder: ReactNode;
  conversation: Pick<ComponentProps<typeof LiveConversationSurface>, "scroll" | "thread">;
  composer: Omit<DraftBoundComposerProps, "mode" | "focusRequestId" | "autoFocus"> &
    Required<Pick<DraftBoundComposerProps, "submissionScopeKey" | "getCurrentSubmissionScopeKey">>;
  fileResolution: ComponentProps<typeof ChatFileResolutionDialog> | null;
  creation: ComponentProps<typeof TrainingCreationPanel> | null;
  approval: ComponentProps<typeof ApprovalRequestCard>;
  trainingHandoff: ReactNode;
  start: {
    message: string;
    webBaseUrl:string|null;
    sync: ComponentProps<typeof WorkspaceSyncButton> | null;
    resourceKind: ComponentProps<typeof ModelTrainingStarterCards>["resourceKind"];
    onOpenModel: ComponentProps<typeof ModelTrainingStarterCards>["onOpenModel"];
  };
};

export function MainConversationPane({
  stream,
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
      {approval.approval && (
        <Suspense fallback={null}>
          <VoiceProviderContext.Provider value={composer.provider}>
            <ApprovalRequestCard {...approval} />
          </VoiceProviderContext.Provider>
        </Suspense>
      )}
    </>
  );
  const { showChatThread } = conversation.scroll;
  return (
    <WorkspaceDockBody tool="chat">
      <ChatControls
        chatTabs={chatTabs}
        ponderMode={ponderMode}
        runningChats={runningChats}
        historySessions={historySessions}
        sessionId={sessionId}
        onOpenSession={onOpenSession}
      />
      <WorkspaceFrame
        as="main"
        panel="chat"
        tabIndex={-1}
        data-thread-session={ponderMode ? undefined : (sessionId ?? undefined)}
        className={`main-pane workspace-main-pane ${mainPaneViewClass("chat", showChatThread)}`}
      >
        {fileResolution && <Suspense fallback={null}><ChatFileResolutionDialog {...fileResolution} /></Suspense>}
        {ponder ??
          (showChatThread ? (
            <Suspense fallback={null}><LiveConversationSurface stream={stream}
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
            /></Suspense>
          ) : (
            <section className="start-panel">
              <div className="start-panel-content">
                <div className="start-welcome">
                  <h1>{start.resourceKind || composer.experience === "development" ? start.message : "What are we working on?"}</h1>
                  {start.sync && <WorkspaceSyncButton {...start.sync} />}
                </div>
                {start.resourceKind || composer.experience === "development" ? <ModelTrainingStarterCards
                  draftStore={composer.draftStore}
                  scopeKey={composer.draftStore.getScopeKey()}
                  submissionScopeKey={composer.submissionScopeKey}
                  getCurrentSubmissionScopeKey={composer.getCurrentSubmissionScopeKey}
                  disabled={composer.running}
                  development={composer.experience === "development"}
                  resourceKind={start.resourceKind}
                  onOpenModel={start.onOpenModel}
                  onFocus={() => setStarterFocusVersion((current) => current + 1)}
                /> : <CollaborationHome base={start.webBaseUrl} draftStore={composer.draftStore} />}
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

function ChatControls({
  chatTabs, ponderMode, runningChats, historySessions, sessionId, onOpenSession,
}: Pick<Props, "chatTabs" | "ponderMode" | "runningChats" | "historySessions" | "sessionId" | "onOpenSession">) {
  const header = useContext(WorkspaceDockHeaderContext);
  const dock = useWorkspaceDock();
  const commands = useWorkspaceCommands();
  const owner = useContext(ChatContextAccountScope);
  const { finished, runningIds } = useChatCompletionActivity(owner, runningChats, dock.isActive("chat") ? sessionId : null);
  const chats = [...runningChats, ...finished];
  return <>
    {header && chats.length > 0 && commands && createPortal(<WorkspaceCommandMenu
      label="Chat activity"
      displayLabel={String(chats.length)}
      triggerClassName={`chat-running-menu${runningChats.length ? " workspace-activity-count" : ""}`}
      actions={chats.map(({ id, title }) => ({
        id,
        label: title,
        description: runningIds.has(id) ? "Running" : "Finished",
        action: () => void commands.open({ kind: "route", route: { kind: "chat", sessionId: id } }),
      }))}
    />, header)}
    {!ponderMode && (
      <WorkspaceTabs label="Chat tabs" className="chat-tabs" value={chatTabs.selected}
        onSelect={chatTabs.select} onClose={chatTabs.close} onTogglePin={chatTabs.togglePin}
        trailing={<ChatTabsTrailing runningIds={runningIds} historySessions={historySessions} sessionId={sessionId} onOpenSession={onOpenSession} />}
        tabs={chatTabs.tabs.map(tab => ({
          value: tab.value, label: tab.label, pinned: tab.pinned, closable: !tab.pinned,
          title: tab.running ? `${tab.label} (running)` : tab.label,
          icon: tab.running ? <span className="chat-picker-running-dot" /> : undefined,
        }))} />
    )}
  </>;
}

/** The new chat button and the conversation list live in the chat tab row, where the tabs they act on are. */
function ChatTabsTrailing({ runningIds, historySessions, sessionId, onOpenSession }:
  Pick<Props, "historySessions" | "sessionId" | "onOpenSession"> & { runningIds: ReadonlySet<string> }) {
  const dock = useWorkspaceDock();
  const tasks=useTeamTasks();
  return <>
    {sessionId && tasks?.board?.sharing && <button type="button" className="workspace-tab-add app-tooltip" data-tooltip="Attach to task" data-tooltip-placement="bottom"
      aria-label="Attach to task" onClick={()=>tasks.open({kind:"session",sessionId})}><ListChecks size={15} aria-hidden /></button>}
    <button type="button" className="workspace-tab-add app-tooltip" data-tooltip="New chat" data-tooltip-placement="bottom"
      aria-label="New chat" onClick={dock.onNewChat}><Plus size={16} aria-hidden /></button>
    {historySessions && <span className="workspace-tabs-end">
      <ChatHistoryPicker sessions={historySessions} selected={sessionId} runningIds={runningIds} onSelect={onOpenSession} />
    </span>}
  </>;
}
