import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ChatProvider, ProviderSettings, Session, WorkspaceKind } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { modelSelectionForSession, normalizeChatModel, projectSelectionKey } from "../lib/app-models";
import { CHAT_SELECTION_KEY, readChatSelectionPreference } from "../lib/chat-selection-preference";
import { clientChoiceStorage, subscribeClientChoices } from "../lib/client-choice-storage";
import { isCloudWorkspaceKind, isHybridWorkspaceSession } from "../lib/workspace-location";

export function shouldForceCloudWorkspaceProviderOpenPond(session: Session | null | undefined): boolean {
  return Boolean(
    session &&
      isCloudWorkspaceKind(session.workspaceKind) &&
      !isHybridWorkspaceSession(session) &&
      session.provider !== "openpond",
  );
}

export function useAppShellEffects({
  activeWorkspaceId,
  activeWorkspaceKind,
  connection,
  expandProject,
  linkedProjectByAppId,
  providerSettings,
  selectedAppId,
  selectedSession,
  selectedSessionId,
  selectedSessionProjectId,
  setDiffPanelExpanded,
  setDraftModel,
  setDraftProvider,
  setError,
  setSelectedAppId,
  setSelectedProjectId,
  setSessions,
}: {
  activeWorkspaceId: string | null;
  activeWorkspaceKind: WorkspaceKind | null;
  connection: ClientConnection | null;
  expandProject: (projectId: string) => void;
  linkedProjectByAppId: Map<string, string>;
  providerSettings: ProviderSettings | null;
  selectedAppId: string | null;
  selectedSession: Session | null;
  selectedSessionId: string | null;
  selectedSessionProjectId: string | null;
  setDiffPanelExpanded: Dispatch<SetStateAction<boolean>>;
  setDraftModel: Dispatch<SetStateAction<string>>;
  setDraftProvider: Dispatch<SetStateAction<ChatProvider>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setSelectedAppId: Dispatch<SetStateAction<string | null>>;
  setSelectedProjectId: Dispatch<SetStateAction<string | null>>;
  setSessions: Dispatch<SetStateAction<Session[]>>;
}) {
  const lastSyncedModelSelectionRef = useRef<string | null>(null);
  const savedChatSelection = useSyncExternalStore(
    subscribeClientChoices,
    () => clientChoiceStorage.getItem(CHAT_SELECTION_KEY),
    () => null,
  );

  useEffect(() => {
    if (!selectedAppId) return;
    const linkedProjectId =
      selectedSessionProjectId ??
      (!selectedSessionId ? (linkedProjectByAppId.get(selectedAppId) ?? null) : null);
    if (!linkedProjectId) return;
    const projectKey = projectSelectionKey("local", linkedProjectId);
    setSelectedAppId(null);
    setSelectedProjectId(projectKey);
    expandProject(projectKey);
  }, [
    expandProject,
    linkedProjectByAppId,
    selectedAppId,
    selectedSessionId,
    selectedSessionProjectId,
    setSelectedAppId,
    setSelectedProjectId,
  ]);

  useEffect(() => {
    setDiffPanelExpanded(false);
  }, [activeWorkspaceId, activeWorkspaceKind, setDiffPanelExpanded]);

  useEffect(() => {
    if (!selectedSessionId) {
      lastSyncedModelSelectionRef.current = null;
      return;
    }
    if (!selectedSession || selectedSession.id !== selectedSessionId) return;
    const savedSelection = readChatSelectionPreference(savedChatSelection)?.bySession?.[selectedSessionId];
    const cloudOnly = isCloudWorkspaceKind(selectedSession.workspaceKind) && !isHybridWorkspaceSession(selectedSession);
    const selection = savedSelection && (!cloudOnly || savedSelection.provider === "openpond")
      ? savedSelection
      : modelSelectionForSession(selectedSession, providerSettings);
    const syncKey = `${selectedSessionId}\u0000${selection.provider}\u0000${selection.model}`;
    if (lastSyncedModelSelectionRef.current === syncKey) return;

    lastSyncedModelSelectionRef.current = syncKey;
    setDraftProvider(selection.provider);
    setDraftModel(selection.model);
  }, [
    providerSettings,
    savedChatSelection,
    selectedSession,
    selectedSessionId,
    setDraftModel,
    setDraftProvider,
  ]);

  useEffect(() => {
    if (!connection || !selectedSession || !shouldForceCloudWorkspaceProviderOpenPond(selectedSession)) return;
    void api
      .patchSession(connection, selectedSession.id, { provider: "openpond" })
      .then((updated) => {
        setSessions((current) =>
          current.map((session) => (session.id === updated.id ? updated : session)),
        );
        setDraftProvider("openpond");
        setDraftModel((current) => normalizeChatModel("openpond", current));
      })
      .catch((providerError) => {
        setError(providerError instanceof Error ? providerError.message : String(providerError));
      });
  }, [connection, selectedSession, setDraftModel, setDraftProvider, setError, setSessions]);
}
