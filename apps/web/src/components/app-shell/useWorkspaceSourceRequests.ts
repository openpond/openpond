import {
  type WorkspaceReadOnlySource,
  type WorkspaceSourceRequest,
} from "../workspace-diff/workspace-source-context";
import { placeholderFile, workspaceSnapshotPath } from "../workspace-diff/workspace-diff-panel-model";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { desktopRouteFromLocation, useDesktopRoute, type DesktopRoute } from "../labs/lab-primary-tab-state";
import { htmlContentPreviewUrl, isHtmlFilePath } from "../../lib/html-preview";
import { connectionQueryScope } from "../../lib/query-scope";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useEffect, useCallback, useLayoutEffect, useRef } from "react";
import type { ChatAttachmentSummary, WorkspaceDiffFile } from "@openpond/contracts";
import { api } from "../../api";
import type { WorkspaceDiffOpenFileRequest, WorkspaceDocumentOrigin } from "../workspace-diff/workspace-diff-panel-model";
import type { MainPaneProps } from "./main-pane-types";

type OpenFile = (request: WorkspaceDiffOpenFileRequest) => void;

export function useWorkspaceSourceRequests(
  accountTeamScopeKey: string,
  activeDockRoute: DesktopRoute | null,
  setOpenDiffFileRequest: OpenFile,
  showToast: MainPaneProps["showToast"],
) {
  const dock = useWorkspaceDock();
  type PendingWorkspaceSource = {
    controller: AbortController;
    location: string;
    scope: string;
    matchesSelection: () => boolean;
    origin?: DesktopRoute;
    result?: WorkspaceReadOnlySource;
  };
  const pendingWorkspaceSource = useRef<PendingWorkspaceSource | null>(null);
  const sourceRequestId = useRef(1_000_000_000);
  function openWorkspaceSource(source: WorkspaceReadOnlySource, origin?: DesktopRoute) {
    pendingWorkspaceSource.current?.controller.abort();
    pendingWorkspaceSource.current = null;
    const path = workspaceSnapshotPath([accountTeamScopeKey, source.kind, source.owner, source.revision], source.path);
    let returnOrigin: WorkspaceDocumentOrigin | null = origin ?? desktopRouteFromLocation(window.location) ?? activeDockRoute;
    if (!origin && returnOrigin?.kind === "chat" && (source.kind === "native-skill" || source.kind === "skill-package")) {
      returnOrigin = { kind: "skill", source: source.kind, owner: source.owner };
    }
    setOpenDiffFileRequest({
      id: ++sourceRequestId.current,
      path,
      file: { ...placeholderFile(path), content: source.content },
      source: true,
      range: source.range,
      origin: returnOrigin,
      documentLabel: source.path,
      documentRevision: source.revision,
    });
    dock.setResume("editor", { section: "files" });
    dock.reveal("editor");
  }
  const workspaceSourceScope = useRef(accountTeamScopeKey);
  workspaceSourceScope.current = accountTeamScopeKey;
  function requestWorkspaceSource(source: WorkspaceSourceRequest | null) {
    pendingWorkspaceSource.current?.controller.abort();
    pendingWorkspaceSource.current = null;
    if (!source) return;
    const pending: PendingWorkspaceSource = {
      controller: new AbortController(),
      location: location.pathname + location.search,
      scope: workspaceSourceScope.current,
      matchesSelection: source.matchesSelection,
      origin: source.origin,
    };
    pendingWorkspaceSource.current = pending;
    void source
      .read(pending.controller.signal)
      .then((result) => {
        if (!result || pendingWorkspaceSource.current !== pending || pending.scope !== workspaceSourceScope.current)
          return;
        if (pending.matchesSelection()) {
          openWorkspaceSource(result, pending.origin);
        } else if (pending.location === location.pathname + location.search) {
          pending.result = result;
          window.setTimeout(() => {
            if (pendingWorkspaceSource.current === pending) pendingWorkspaceSource.current = null;
          }, 5_000);
        }
      })
      .catch((error) => {
        if (
          !pending.controller.signal.aborted &&
          pendingWorkspaceSource.current === pending &&
          pending.matchesSelection()
        )
          showToast(error instanceof Error ? error.message : "Could not open the saved source.", "error");
      })
      .finally(() => {
        if (pendingWorkspaceSource.current === pending && !pending.result)
          pendingWorkspaceSource.current = null;
      });
  }
  useEffect(() => {
    const pending = pendingWorkspaceSource.current;
    if (!pending) return;
    if (
      pending.scope !== accountTeamScopeKey ||
      (pending.location !== location.pathname + location.search && !pending.matchesSelection())
    ) {
      pending.controller.abort();
      pendingWorkspaceSource.current = null;
    } else if (pending.result && pending.matchesSelection()) {
      openWorkspaceSource(pending.result, pending.origin);
    }
  }, [accountTeamScopeKey, activeDockRoute]);
  useEffect(() => () => pendingWorkspaceSource.current?.controller.abort(), []);
  return { sourceRequestId, openWorkspaceSource, requestWorkspaceSource };
}

export function useAttachmentPreview(
  connection: MainPaneProps["connection"],
  handleOpenBrowserLink: (href: string) => void,
  onShowFilePreview: MainPaneProps["onShowFilePreview"],
  setOpenDiffFileRequest: OpenFile,
  showToast: MainPaneProps["showToast"],
) {
  const route = useDesktopRoute();
  const { owner, projectKey, authorityLost } = useProjectMemberships();
  const scope = JSON.stringify([connectionQueryScope(connection), owner, projectKey, authorityLost]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), [scope, route]);

  return useCallback(
    async (attachment: ChatAttachmentSummary) => {
      active.current?.abort();
      active.current = null;
      const reference = attachment.filePreview ?? attachment.imagePreview;
      if (!connection || !reference) {
        showToast("File content is not available for this attachment.", "error");
        return;
      }
      const request = new AbortController();
      active.current = request;
      const address = window.location.href;
      const isCurrent = () => !request.signal.aborted && active.current === request &&
        currentScope.current === scope && window.location.href === address;
      try {
        const displayName = attachment.name.trim().replace(/[\\/]+/g, "-") || "attachment.txt";
        const path = workspaceSnapshotPath([scope, "chat-attachment", reference.sessionId, reference.turnId, reference.attachmentId], displayName);
        const file: WorkspaceDiffFile = {
          path,
          status: "",
          additions: 0,
          deletions: 0,
          patch: "",
          content: null,
        };
        let imageUrl: string | undefined;
        let htmlUrl: string | undefined;
        if (attachment.filePreview) {
          const payload = await api.chatAttachmentFile(connection, attachment.filePreview, { signal: request.signal });
          if (!isCurrent()) return;
          file.content = payload.content;
          if (isHtmlFilePath(displayName)) {
            htmlUrl = await htmlContentPreviewUrl(connection, displayName, payload.content, request.signal);
          }
        } else if (attachment.imagePreview) {
          const payload = await api.signChatAttachmentImageUrl(connection, attachment.imagePreview, { signal: request.signal });
          imageUrl = payload.url;
        }
        if (!isCurrent()) return;
        if (htmlUrl) handleOpenBrowserLink(htmlUrl);
        else onShowFilePreview();
        setOpenDiffFileRequest({
          id: Date.now(),
          path,
          documentLabel: displayName,
          source: Boolean(htmlUrl),
          file,
          ...(imageUrl ? { imageUrl } : {}),
        });
      } catch (error) {
        if (isCurrent()) showToast(error instanceof Error ? error.message : "Could not open this attachment.", "error");
      } finally {
        if (active.current === request) active.current = null;
      }
    },
    [connection, handleOpenBrowserLink, onShowFilePreview, scope, setOpenDiffFileRequest, showToast],
  );
}
