import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { WorkspaceDiffSummary, WorkspaceState } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import type { AppView } from "../lib/app-models";
import {
  createWorkspaceRefreshCoordinator,
  isAbortError,
  workspaceDiffRefreshKey,
  workspaceStatusRefreshKey,
} from "../lib/workspace-refresh-coordinator";

type UseWorkspaceControllerInput = {
  connection: ClientConnection | null;
  activeWorkspaceAppId: string | null | undefined;
  view: AppView;
  shouldLoadWorkspaceDiff: boolean;
  sidebarWorkspaceAppIds: string[];
  setError: Dispatch<SetStateAction<string | null>>;
};

type RefreshWorkspaceDiffOptions = {
  silent?: boolean;
};

export function useWorkspaceController({
  connection,
  activeWorkspaceAppId,
  view,
  shouldLoadWorkspaceDiff,
  sidebarWorkspaceAppIds,
  setError,
}: UseWorkspaceControllerInput) {
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState | null>(null);
  const [workspaceStates, setWorkspaceStates] = useState<Record<string, WorkspaceState>>({});
  const [workspaceDiff, setWorkspaceDiff] = useState<WorkspaceDiffSummary | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [diffBusy, setDiffBusy] = useState(false);
  const requestedWorkspaceStatusAppIds = useRef<Set<string>>(new Set());
  const [refreshCoordinator] = useState(createWorkspaceRefreshCoordinator);

  const visibleWorkspaceState =
    activeWorkspaceAppId
      ? (workspaceStates[activeWorkspaceAppId] ?? (workspaceState?.appId === activeWorkspaceAppId ? workspaceState : null))
      : null;
  const visibleWorkspaceDiff = workspaceDiff?.appId === activeWorkspaceAppId ? workspaceDiff : null;
  const shouldTrackActiveWorkspace = view === "chat" || view === "labs";

  const rememberWorkspaceState = useCallback((state: WorkspaceState) => {
    requestedWorkspaceStatusAppIds.current.add(state.appId);
    setWorkspaceState(state);
    setWorkspaceStates((current) => ({
      ...current,
      [state.appId]: state,
    }));
  }, []);

  const refreshWorkspace = useCallback(
    async (appId: string | null | undefined, ensure = false) => {
      if (!connection || !appId) {
        setWorkspaceState(null);
        return null;
      }
      setWorkspaceBusy(true);
      const request = refreshCoordinator.request(
        workspaceStatusRefreshKey(connection, appId, ensure),
        (signal) => api.workspaceStatus(connection, appId, ensure, { signal }),
      );
      try {
        const state = await request.promise;
        rememberWorkspaceState(state);
        if (ensure && state.error) {
          setError(`Workspace sync failed: ${state.error}`);
        } else if (ensure) {
          setError(null);
        }
        return state;
      } catch (workspaceError) {
        if (isAbortError(workspaceError)) return null;
        setWorkspaceState(null);
        setError(workspaceError instanceof Error ? workspaceError.message : String(workspaceError));
        return null;
      } finally {
        request.release();
        setWorkspaceBusy(false);
      }
    },
    [connection, refreshCoordinator, rememberWorkspaceState, setError]
  );

  const refreshWorkspaceDiff = useCallback(
    async (
      appId: string | null | undefined = activeWorkspaceAppId,
      options: RefreshWorkspaceDiffOptions = {},
    ) => {
      if (!connection || !appId) {
        setWorkspaceDiff(null);
        return null;
      }
      if (!options.silent) setDiffBusy(true);
      const request = refreshCoordinator.request(
        workspaceDiffRefreshKey(connection, appId),
        (signal) => api.workspaceDiff(connection, appId, { signal }),
      );
      try {
        const diff = await request.promise;
        setWorkspaceDiff(diff);
        return diff;
      } catch (diffError) {
        if (isAbortError(diffError)) return null;
        setWorkspaceDiff(null);
        setError(diffError instanceof Error ? diffError.message : String(diffError));
        return null;
      } finally {
        request.release();
        if (!options.silent) setDiffBusy(false);
      }
    },
    [activeWorkspaceAppId, connection, refreshCoordinator, setError]
  );

  useEffect(() => {
    if (!connection || !activeWorkspaceAppId || !shouldTrackActiveWorkspace) {
      setWorkspaceState(null);
      setWorkspaceDiff(null);
      setWorkspaceBusy(false);
      return;
    }
    let cancelled = false;
    const statusRequest = refreshCoordinator.request(
      workspaceStatusRefreshKey(connection, activeWorkspaceAppId, false),
      (signal) => api.workspaceStatus(connection, activeWorkspaceAppId, false, { signal }),
    );
    setWorkspaceBusy(true);
    statusRequest.promise
      .then((state) => {
        if (cancelled) return;
        rememberWorkspaceState(state);
        if (!state.initialized) {
          setWorkspaceDiff((current) => (current?.appId === state.appId ? null : current));
        }
      })
      .catch((workspaceError) => {
        if (isAbortError(workspaceError)) return;
        if (cancelled) return;
        setWorkspaceState(null);
        setError(workspaceError instanceof Error ? workspaceError.message : String(workspaceError));
      })
      .finally(() => {
        statusRequest.release();
        if (!cancelled) setWorkspaceBusy(false);
      });
    return () => {
      cancelled = true;
      statusRequest.release();
    };
  }, [
    activeWorkspaceAppId,
    connection,
    refreshCoordinator,
    rememberWorkspaceState,
    setError,
    shouldTrackActiveWorkspace,
  ]);

  useEffect(() => {
    if (!connection || !activeWorkspaceAppId || !shouldTrackActiveWorkspace) {
      setWorkspaceDiff(null);
      return;
    }
    if (!visibleWorkspaceState?.initialized) {
      if (visibleWorkspaceState && !visibleWorkspaceState.initialized) {
        setWorkspaceDiff((current) => (current?.appId === activeWorkspaceAppId ? null : current));
      }
      return;
    }
    if (!shouldLoadWorkspaceDiff) {
      return;
    }
    void refreshWorkspaceDiff(activeWorkspaceAppId);
  }, [
    activeWorkspaceAppId,
    connection,
    refreshWorkspaceDiff,
    shouldLoadWorkspaceDiff,
    shouldTrackActiveWorkspace,
    visibleWorkspaceState?.dirty,
    visibleWorkspaceState?.initialized,
  ]);

  useEffect(() => {
    if (!connection || sidebarWorkspaceAppIds.length === 0) return undefined;
    const sidebarConnection = connection;
    let cancelled = false;
    let release: (() => void) | undefined;
    async function loadSidebarStatuses() {
      if (release) return;
      for (const appId of sidebarWorkspaceAppIds) {
        if (cancelled || document.hidden) return;
        if (requestedWorkspaceStatusAppIds.current.has(appId)) continue;
        const request = refreshCoordinator.request(
          workspaceStatusRefreshKey(sidebarConnection, appId, false),
          (signal) => api.workspaceStatus(sidebarConnection, appId, false, { signal }),
        );
        release = request.release;
        try {
          const state = await request.promise;
          if (!cancelled) rememberWorkspaceState(state);
        } catch {
          // The active workspace read reports its own errors.
        } finally {
          request.release();
          release = undefined;
        }
      }
    }
    const onVisible = () => { if (!document.hidden) void loadSidebarStatuses(); };
    const initial = window.setTimeout(onVisible, 1_250);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      release?.();
      window.clearTimeout(initial);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [connection, refreshCoordinator, rememberWorkspaceState, sidebarWorkspaceAppIds]);

  useEffect(() => () => refreshCoordinator.cancelAll(), [refreshCoordinator]);

  return {
    workspaceState,
    workspaceStates,
    workspaceDiff,
    workspaceBusy,
    diffBusy,
    visibleWorkspaceState,
    visibleWorkspaceDiff,
    rememberWorkspaceState,
    refreshWorkspace,
    refreshWorkspaceDiff,
    setWorkspaceBusy,
  };
}
