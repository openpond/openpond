import { useEffect, useRef } from "react";
import type { ChatContextTarget } from "@openpond/contracts";
import type { ClientConnection } from "../api";
import type { ShowAppToast } from "../app/app-state";
import { CHAT_CONTEXT_REVIEW_REQUESTED, useChatContextSelection } from "./useChatContextSelection";

export type BenchmarkReviewRequest = {
  id: number;
  sessionId: string;
  scopeId: string;
  accountScope: string;
  consume: () => void;
};

export function useTrainingSidebarContext({ connection, sessionId, accountScope, active, onOpen, selectionRequest, benchmarkReviewRequest, showToast }: {
  connection: ClientConnection | null; sessionId: string | null; accountScope: string; active: boolean; onOpen: () => void;
  selectionRequest?: { id: string; target: ChatContextTarget | null } | null;
  benchmarkReviewRequest: BenchmarkReviewRequest | null;
  showToast: ShowAppToast;
}) {
  const context = useChatContextSelection(active ? connection : null, sessionId, accountScope);
  const handledRequest = useRef<string | null>(null);
  const handledBenchmarkReview = useRef<number | null>(null);
  useEffect(() => {
    if (!active || sessionId || !connection || !selectionRequest || context.selecting || handledRequest.current === selectionRequest.id) return;
    handledRequest.current = selectionRequest.id;
    if (!selectionRequest.target && !context.selection) return;
    void context.select(selectionRequest.target).catch(error =>
      showToast(error instanceof Error ? error.message : String(error), "error"));
  }, [active, sessionId, connection, selectionRequest, context.selecting, context.select, context.selection, showToast]);
  useEffect(() => {
    if (!active || !connection || !sessionId || !benchmarkReviewRequest || context.selecting || context.selectionPending ||
      benchmarkReviewRequest.sessionId !== sessionId || benchmarkReviewRequest.accountScope !== accountScope ||
      handledBenchmarkReview.current === benchmarkReviewRequest.id) return;
    handledBenchmarkReview.current = benchmarkReviewRequest.id;
    benchmarkReviewRequest.consume();
    const { scopeId } = benchmarkReviewRequest;
    void context.select({ kind: "experiment", id: scopeId, scopeId, sessionId, location: "local" }, { configureDraft: true })
      .catch(error => showToast(error instanceof Error ? error.message : String(error), "error"));
  }, [active, connection, sessionId, accountScope, benchmarkReviewRequest, context.selecting, context.selectionPending, context.select, showToast]);
  useEffect(() => {
    const reviewRequested = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string | null; scope: string }>).detail;
      if (!active || detail?.sessionId !== sessionId || detail.scope !== context.scope) return;
      onOpen();
    };
    window.addEventListener(CHAT_CONTEXT_REVIEW_REQUESTED, reviewRequested);
    return () => window.removeEventListener(CHAT_CONTEXT_REVIEW_REQUESTED, reviewRequested);
  }, [active, sessionId, context.scope, onOpen]);
  return context.selection?.target.kind === "dataset" ? "Experiment draft"
    : context.selection?.model?.name ?? context.selection?.label ?? "Ponder";
}
