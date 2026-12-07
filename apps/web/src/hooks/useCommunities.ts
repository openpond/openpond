import type {
  CommunityNotificationMode,
  CommunityPreview,
  CommunitySummary,
} from "@openpond/contracts";
import { useCallback, useMemo, useRef, useState } from "react";
import { skipToken, useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { api, type ClientConnection } from "../api";
import { isApiAccessDenied } from "../api/api-client";
import { connectionQueryScope } from "../lib/query-scope";

export type CommunityMembershipErrorKind =
  | "rules_stale"
  | "membership_lost"
  | "join_conflict"
  | "unknown";

export type CommunityMembershipError = {
  kind: CommunityMembershipErrorKind;
  message: string;
};

const discoveryStaleTime = 30_000;

export function useCommunities(input: {
  connection: ClientConnection | null;
  accountScopeKey: string | null;
}) {
  const { connection, accountScopeKey } = input;
  const queryClient = useQueryClient();
  const connectionKey = connectionQueryScope(connection);
  const discoveryKey = useMemo(() => ["desktop-communities", connectionKey, accountScopeKey], [connectionKey, accountScopeKey]);
  const scope = JSON.stringify(discoveryKey);
  type Discovery = Awaited<ReturnType<typeof api.communities>>;
  const discovery = useInfiniteQuery({
    queryKey: discoveryKey,
    queryFn: connection ? ({ pageParam }) => api.communities(connection, pageParam) : skipToken,
    initialPageParam: null as string | null,
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: false,
    retry: false,
    staleTime: discoveryStaleTime,
  });
  const { refetch, fetchNextPage, hasNextPage, isFetching } = discovery;
  const items = useMemo(() => isApiAccessDenied(discovery.error) ? [] :
    discovery.data?.pages.reduce<CommunitySummary[]>((current, page) => mergeCommunities(current, page.items), []) ?? [],
    [discovery.data, discovery.error]);
  const [selection, setSelection] = useState<{ scope: string; id: string } | null>(null);
  const selectedCommunityId = selection?.scope === scope ? selection.id : null;
  const [retainedPreview, setPreview] = useState<{ scope: string; value: CommunityPreview } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [membershipBusy, setMembershipBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [membershipError, setMembershipError] = useState<CommunityMembershipError | null>(null);
  const [membershipVersion, setMembershipVersion] = useState(0);
  const selectionVersion = useRef(0);
  const currentScope = useRef(scope);
  currentScope.current = scope;

  const selectedSummary = useMemo(
    () => items.find((community) => community.id === selectedCommunityId) ?? null,
    [items, selectedCommunityId],
  );
  const preview = selectedSummary && retainedPreview?.scope === scope && retainedPreview.value.id === selectedSummary.id
    ? retainedPreview.value : null;

  const refresh = useCallback(async () => connection ? !(await refetch()).isError : false, [connection, refetch]);
  const ensureDiscovery = useCallback(() => {
    const updatedAt = queryClient.getQueryState(discoveryKey)?.dataUpdatedAt ?? 0;
    if (connection && Date.now() - updatedAt >= discoveryStaleTime) void refetch({ cancelRefetch: false });
  }, [connection, discoveryKey, queryClient, refetch]);
  const loadMore = useCallback(async () => hasNextPage && !isFetching ?
    !(await fetchNextPage()).isError : false, [fetchNextPage, hasNextPage, isFetching]);

  const loadPreview = useCallback(async (community: CommunitySummary) => {
    if (!connection) return null;
    const version = ++selectionVersion.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await api.communityPreview(connection, community.slug);
      if (currentScope.current === scope && selectionVersion.current === version) setPreview({ scope, value: result });
      return result;
    } catch (error) {
      if (currentScope.current === scope && selectionVersion.current === version) setPreviewError(messageFor(error));
      return null;
    } finally {
      if (currentScope.current === scope && selectionVersion.current === version) setPreviewLoading(false);
    }
  }, [connection, scope]);

  const selectCommunity = useCallback((communityId: string) => {
    const community = items.find((item) => item.id === communityId);
    if (!community) return;
    setSelection({ scope, id: community.id });
    setPreview((current) => current?.scope === scope && current.value.id === community.id ? current : null);
    setMembershipError(null);
    void loadPreview(community);
  }, [items, loadPreview, scope]);

  const showDiscovery = useCallback(() => {
    selectionVersion.current += 1;
    setSelection(null);
    setPreview(null);
    setPreviewError(null);
    setMembershipError(null);
  }, []);

  const reconcileSelected = useCallback(async () => {
    const selected = selectedSummary;
    await refresh();
    if (selected) await loadPreview(selected);
  }, [loadPreview, refresh, selectedSummary]);

  const join = useCallback(async () => {
    if (!connection || !preview?.currentRules || membershipBusy) return false;
    setMembershipBusy(true);
    setMembershipError(null);
    try {
      await api.joinCommunity(connection, preview.id, preview.currentRules.id);
      setMembershipVersion((version) => version + 1);
      await reconcileSelected();
      return true;
    } catch (error) {
      const parsed = membershipErrorFor(error);
      setMembershipError(parsed);
      if (parsed.kind === "rules_stale") await reconcileSelected();
      return false;
    } finally {
      setMembershipBusy(false);
    }
  }, [connection, membershipBusy, preview, reconcileSelected]);

  const acceptRules = useCallback(async () => {
    if (!connection || !preview?.currentRules || membershipBusy) return false;
    setMembershipBusy(true);
    setMembershipError(null);
    try {
      await api.acceptCommunityRules(connection, preview.id, preview.currentRules.id);
      setMembershipVersion((version) => version + 1);
      await reconcileSelected();
      return true;
    } catch (error) {
      const parsed = membershipErrorFor(error);
      setMembershipError(parsed);
      if (parsed.kind === "rules_stale") await reconcileSelected();
      return false;
    } finally {
      setMembershipBusy(false);
    }
  }, [connection, membershipBusy, preview, reconcileSelected]);

  const leave = useCallback(async () => {
    if (!connection || !preview || membershipBusy) return false;
    setMembershipBusy(true);
    setMembershipError(null);
    try {
      await api.leaveCommunity(connection, preview.id);
      setMembershipVersion((version) => version + 1);
      await reconcileSelected();
      return true;
    } catch (error) {
      setMembershipError(membershipErrorFor(error));
      return false;
    } finally {
      setMembershipBusy(false);
    }
  }, [connection, membershipBusy, preview, reconcileSelected]);

  const updateNotifications = useCallback(async (mode: CommunityNotificationMode) => {
    if (!connection || !preview || membershipBusy) return false;
    setMembershipBusy(true);
    setMembershipError(null);
    try {
      await api.updateCommunityNotifications(connection, preview.id, mode);
      queryClient.setQueryData<InfiniteData<Discovery>>(discoveryKey, current => current && ({
        ...current,
        pages: current.pages.map(page => ({
          ...page,
          items: page.items.map(item => item.id === preview.id && item.membership
            ? { ...item, membership: { ...item.membership, notificationMode: mode } } : item),
        })),
      }));
      setPreview((current) => current?.scope === scope && current.value.id === preview.id && current.value.membership
        ? { scope, value: { ...current.value, membership: { ...current.value.membership, notificationMode: mode } } }
        : current);
      return true;
    } catch (error) {
      setMembershipError(membershipErrorFor(error));
      return false;
    } finally {
      setMembershipBusy(false);
    }
  }, [connection, discoveryKey, membershipBusy, preview, queryClient, scope]);

  return {
    items,
    nextCursor: discovery.data?.pages.at(-1)?.nextCursor ?? null,
    selectedCommunityId,
    selectedSummary,
    preview,
    discoveryLoading: discovery.isFetching,
    previewLoading,
    membershipBusy,
    discoveryError: discovery.error?.message ?? null,
    previewError,
    membershipError,
    membershipVersion,
    ensureDiscovery,
    refresh,
    loadMore,
    showDiscovery,
    selectCommunity,
    join,
    acceptRules,
    leave,
    updateNotifications,
    clearMembershipError: () => setMembershipError(null),
  };
}

function mergeCommunities(current: CommunitySummary[], incoming: CommunitySummary[]): CommunitySummary[] {
  const merged = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  return [...merged.values()];
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function membershipErrorFor(error: unknown): CommunityMembershipError {
  const message = messageFor(error);
  if (message.includes("community_rules_version_stale")) {
    return { kind: "rules_stale", message: "The community rules changed. Review the newest version and try again." };
  }
  if (message.includes("community_membership_required")) {
    return { kind: "membership_lost", message: "Your community membership is no longer active." };
  }
  if (message.includes("community_join_closed") || message.includes("community_invalid_request")) {
    return { kind: "join_conflict", message: "The community could not be joined in its current state." };
  }
  return { kind: "unknown", message };
}
