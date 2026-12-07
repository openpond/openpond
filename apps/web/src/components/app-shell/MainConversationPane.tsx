import { Suspense, useState, type ComponentProps, type ReactNode } from "react";
import type { Session } from "@openpond/contracts";
import { ApprovalRequestCard } from "../chat/ApprovalRequestCard";
import { ChatFileResolutionDialog } from "../chat/ChatFileResolutionDialog";
import { ConversationSurface } from "../chat/ConversationSurface";
import { DraftBoundComposer, type DraftBoundComposerProps } from "../chat/DraftBoundComposer";
import { ModelTrainingStarterCards } from "../chat/ModelTrainingStarterCards";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { WorkspaceSyncButton, mainPaneViewClass } from "./MainPaneControls";
import { TrainingCreationPanel } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

type Props = {
  session: Session | null;
  sessionId: string | null;
  onOpenSession: MainPaneProps["onOpenSession"];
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
