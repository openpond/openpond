import { useCallback, useEffect, useRef, useState } from "react";
import { connectionQueryScope } from "../lib/query-scope";
import { localFileWorkspaceId } from "../lib/local-file-workspace";
import { api, type ClientConnection } from "../api";
import { cleanChatFileReference, normalizeChatFilePath } from "../lib/chat-file-links";
import { splitFileLocation, type OpenFileOptions } from "../lib/file-locations";
import { absoluteLocalVideoPath } from "../lib/local-video";
import { revealLocalFile } from "../lib/desktop-files";
import { htmlPreviewUrl, isHtmlFilePath } from "../lib/html-preview";
import { isWorkspaceImagePath } from "../lib/workspace-images";
import { readSandboxFile } from "../components/workspace-diff/workspace-diff-file-model";
import { placeholderFile, workspaceSnapshotPath } from "../components/workspace-diff/workspace-diff-panel-model";
import type { ShowAppToast } from "../app/app-state";
import type { WorkspaceDiffOpenFileRequest } from "../components/workspace-diff/workspace-diff-panel-model";
import { useProjectMemberships } from "./useProjectMemberships";

export function useChatFileOpen({
  conversationKey,
  connection,
  handleOpenBrowserLink,
  activeWorkspaceAppId,
  rightSidebarUsesSandbox,
  rightSidebarSandboxId,
  onShowDiffPanel,
  showToast,
  workspaceRootPath,
  setOpenDiffFileRequest,
  loadWorkspaceFiles = false,
}: {
  conversationKey: string | null;
  connection: ClientConnection | null;
  handleOpenBrowserLink: (url: string) => void;
  activeWorkspaceAppId: string | null;
  rightSidebarUsesSandbox: boolean;
  rightSidebarSandboxId: string | null;
  onShowDiffPanel: () => void;
  showToast: ShowAppToast;
  workspaceRootPath: string | null;
  setOpenDiffFileRequest: (request: WorkspaceDiffOpenFileRequest) => void;
  loadWorkspaceFiles?: boolean;
}) {
  const [fileResolution, setFileResolution] = useState<{
    requestedPath: string; candidates: string[]; truncated: boolean; options?: OpenFileOptions;
  } | null>(null);
  const requestVersion = useRef(0);
  const scopeVersion = useRef(0);
  const connectionScope = connectionQueryScope(connection);
  const { owner, projectKey, authorityLost } = useProjectMemberships();
  const previewScope = JSON.stringify([connectionScope, owner, projectKey, authorityLost, conversationKey, activeWorkspaceAppId,
    rightSidebarUsesSandbox, rightSidebarSandboxId, workspaceRootPath]);
  const currentPreviewScope = useRef(previewScope);
  currentPreviewScope.current = previewScope;
  useEffect(() => {
    requestVersion.current++;
    setFileResolution(null);
    return () => { requestVersion.current++; };
  }, [connectionScope, activeWorkspaceAppId, conversationKey, rightSidebarSandboxId]);
  useEffect(() => {
    scopeVersion.current++;
    return () => { scopeVersion.current++; };
  }, [connectionScope, conversationKey]);
  const openResolvedFile = useCallback(
    async (path: string, options?: OpenFileOptions, exactPath = false) => {
      const version = requestVersion.current;
      const isCurrent = () => version === requestVersion.current && currentPreviewScope.current === previewScope;
      async function openBrowserPreview(preview: Promise<string>, failure: string) {
        try {
          const url = await preview;
          if (isCurrent()) handleOpenBrowserLink(url);
        } catch (error) {
          if (isCurrent()) showToast(error instanceof Error ? error.message : failure, "error");
        }
      }
      if (/[\\/]$/.test(path)) {
        const target = /^(?:[~/\\]|[A-Za-z]:)/.test(path) ? path : workspaceRootPath ? `${workspaceRootPath}/${path}` : path;
        void revealLocalFile(target).then((opened) => {
          if (!opened) showToast("Open this folder in the desktop app on the machine where it was created.", "error");
        });
        return;
      }
      const targetSandboxId = options?.local ? null : options?.sandboxId ?? (rightSidebarUsesSandbox ? rightSidebarSandboxId : null);
      const htmlWorkspaceId = targetSandboxId ?? (options?.local ? localFileWorkspaceId(path) : activeWorkspaceAppId);
      if (isHtmlFilePath(path) && !options?.source && connection && htmlWorkspaceId) {
        void openBrowserPreview(
          htmlPreviewUrl(connection, htmlWorkspaceId, path, targetSandboxId ? "sandbox" : "local"),
          "Could not open HTML preview.",
        );
        return;
      }
      const videoPath = absoluteLocalVideoPath(path, workspaceRootPath);
      if (videoPath && connection) {
        void openBrowserPreview(api.signLocalVideoUrl(connection, { path: videoPath }).then(({ url }) => url),
          "Could not open this video.");
        return;
      }
      // Load the document renderer alongside its bytes rather than beginning
      // a second download only after the file response completes.
      if (/\.pdf$/i.test(path)) void import("../components/workspace-diff/pdf-renderer").catch(() => {});
      if (/\.pptx$/i.test(path)) void import("../components/workspace-diff/WorkspacePresentationPreview").catch(() => {});
      if (/\.docx$/i.test(path)) {
        void import("../components/workspace-diff/FilePagePreview").catch(() => {});
        void import("docx-preview").catch(() => {});
      }
      if (targetSandboxId && connection && (options?.sandboxId || loadWorkspaceFiles)) {
        const version = scopeVersion.current;
        const loadId = nextFileRequestId();
        const previewPath = loadWorkspaceFiles ? path : workspaceSnapshotPath([connectionScope, "sandbox-preview", targetSandboxId], path);
        onShowDiffPanel();
        setOpenDiffFileRequest({ id: nextFileRequestId(), loadId, sandboxId: targetSandboxId, path: previewPath, documentLabel: path, file: placeholderFile(previewPath), loading: true });
        try {
          const file = await readSandboxFile(connection, targetSandboxId, path);
          if (version !== scopeVersion.current) return;
          const imageUrl = isWorkspaceImagePath(file.path) && file.content
            ? `data:image/${/\.jpe?g$/i.test(path) ? "jpeg" : path.split(".").pop()};base64,${file.content}` : undefined;
          setOpenDiffFileRequest({ id: nextFileRequestId(), loadId, sandboxId: targetSandboxId, path: previewPath, documentLabel: path,
            file: { ...file, path: previewPath }, imageUrl, range: options?.range, source: options?.source });
        } catch (error) {
          if (version === scopeVersion.current) setOpenDiffFileRequest({ id: nextFileRequestId(), loadId, sandboxId: targetSandboxId, path: previewPath,
            documentLabel: path, file: placeholderFile(previewPath), error: error instanceof Error ? error.message : "Could not open this file." });
        }
        return;
      }
      const normalizedFile = normalizeChatFilePath(path, { workspaceRootPath });
      const filePath = options?.local ? path : normalizedFile?.path ?? path;
      const standaloneWorkspaceId = localFileWorkspaceId(filePath);
      const resolvedOutsideChatRoot = exactPath && standaloneWorkspaceId && workspaceRootPath && !withinWorkspaceRoot(filePath, workspaceRootPath);
      const localWorkspaceId = options?.local || resolvedOutsideChatRoot || (!activeWorkspaceAppId && !rightSidebarUsesSandbox)
        ? standaloneWorkspaceId : loadWorkspaceFiles ? activeWorkspaceAppId : null;
      if (connection && localWorkspaceId) {
        const version = scopeVersion.current;
        const loadId = nextFileRequestId();
        onShowDiffPanel();
        setOpenDiffFileRequest({ id: nextFileRequestId(), loadId, sandboxId: null, path: filePath, file: placeholderFile(filePath), loading: true });
        try {
          const image = standaloneWorkspaceId && isWorkspaceImagePath(filePath) ? await api.signLocalImageUrl(connection, { path: filePath }) : null;
          const file = image ? placeholderFile(filePath) : await api.workspaceFile(connection, localWorkspaceId, filePath);
          const imageUrl = image?.url ?? (isWorkspaceImagePath(filePath) && file.contentEncoding === "base64" && file.content
            ? `data:image/${/\.jpe?g$/i.test(filePath) ? "jpeg" : filePath.split(".").pop()};base64,${file.content}` : undefined);
          if (version !== scopeVersion.current) return;
          setOpenDiffFileRequest({ id: nextFileRequestId(), loadId, sandboxId: null, path: filePath, documentLabel: filePath,
            file: { ...file, path: filePath }, imageUrl, range: options?.range, source: options?.source });
        } catch (error) {
          if (version === scopeVersion.current) setOpenDiffFileRequest({ id: nextFileRequestId(), loadId, sandboxId: null, path: filePath, file: placeholderFile(filePath), error: error instanceof Error ? error.message : "Could not open this file." });
        }
        return;
      }
      if (loadWorkspaceFiles) {
        showToast("The source workspace for this conversation is unavailable.", "error");
        return;
      }
      onShowDiffPanel();
      const workspaceId = targetSandboxId ?? activeWorkspaceAppId;
      setOpenDiffFileRequest({
        id: nextFileRequestId(),
        path: options?.source && isHtmlFilePath(path) ? (normalizedFile?.path ?? path).replace(/[?#].*$/, "") : normalizedFile?.path ?? path,
        source: options?.source,
        range: options?.range,
        exactPath,
        workingSource: workspaceId ? { kind: targetSandboxId ? "sandbox" : "local", workspaceId } : undefined,
      });
    },
    [
      connection,
      connectionScope,
      handleOpenBrowserLink,
      activeWorkspaceAppId,
      rightSidebarUsesSandbox,
      rightSidebarSandboxId,
      previewScope,
      onShowDiffPanel,
      showToast,
      workspaceRootPath,
      setOpenDiffFileRequest,
      loadWorkspaceFiles,
    ]
  );
  const handleOpenFileInSidebar = useCallback((target: string, options?: OpenFileOptions) => {
    const version = ++requestVersion.current;
    setFileResolution(null);
    if (/^https?:\/\//i.test(target)) { handleOpenBrowserLink(target); return; }
    const { path: requestedPath, range } = splitFileLocation(cleanChatFileReference(target));
    if (range && !options?.range) options = { ...options, range, source: true };
    const explicitLocalPath = !options?.sandboxId && Boolean(localFileWorkspaceId(requestedPath)) && !withinWorkspaceRoot(requestedPath, workspaceRootPath)
      && (!rightSidebarUsesSandbox || !/^\/workspace(?:\/|$)/.test(requestedPath));
    if (options?.local || options?.sandboxId || explicitLocalPath || !connection || !activeWorkspaceAppId || rightSidebarUsesSandbox) {
      openResolvedFile(requestedPath, explicitLocalPath ? { ...options, local: true } : options);
      return;
    }
    const normalized = normalizeChatFilePath(requestedPath)?.path ?? requestedPath;
    const htmlSuffix = isHtmlFilePath(normalized) ? normalized.match(/[?#].*$/)?.[0] ?? "" : "";
    const lookupPath = htmlSuffix ? normalized.slice(0, -htmlSuffix.length) : normalized;
    // A reconnect can delay path resolution. Acknowledge the click before
    // waiting for the server, while keeping ambiguous-file selection intact.
    if (!isHtmlFilePath(normalized) || options?.source) onShowDiffPanel();
    void api.resolveWorkspaceFile(connection, activeWorkspaceAppId, lookupPath).then(result => {
      if (version !== requestVersion.current) return;
      if (result.status === "resolved") {
        openResolvedFile(result.kind === "directory" ? `${result.path}/` : `${result.path}${htmlSuffix}`, options, true);
      } else if (result.candidates.length) {
        setFileResolution({ requestedPath, candidates: result.candidates.map(path => `${path}${htmlSuffix}`), truncated: result.truncated, options });
      } else {
        showToast(result.truncated
          ? "The project search reached its limit. Open this file using its full path."
          : `Could not find ${requestedPath} in this project's folders. Try its full path.`, "error");
      }
    }).catch(error => {
      if (version === requestVersion.current) showToast(error instanceof Error ? error.message : "Could not locate this file.", "error");
    });
  }, [connection, activeWorkspaceAppId, rightSidebarUsesSandbox, workspaceRootPath, openResolvedFile, handleOpenBrowserLink, onShowDiffPanel, showToast]);
  const dismissFileResolution = useCallback(() => setFileResolution(null), []);
  const selectFileResolution = useCallback((path: string) => {
    const options = fileResolution?.options;
    setFileResolution(null);
    handleOpenFileInSidebar(path, options);
  }, [fileResolution, handleOpenFileInSidebar]);
  return { handleOpenFileInSidebar, fileResolution, dismissFileResolution, selectFileResolution };

}

let requestId = 0;
function nextFileRequestId() { return ++requestId; }

function withinWorkspaceRoot(path: string, root: string | null): boolean {
  return Boolean(root && path.replaceAll("\\", "/").startsWith(root.replaceAll("\\", "/").replace(/\/+$/, "") + "/"));
}
