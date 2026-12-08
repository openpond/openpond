import { normalizeSidebarFilePath, sidebarFileBookmarkId, type SidebarFileBookmark, type SidebarFileStatus } from "@openpond/contracts";
import { useCallback, useMemo } from "react";
import { localFileWorkspaceId } from "../../lib/local-file-workspace";
import { isProjectEditorPath, projectEditorPath, projectEditorTarget, type ProjectEditorRoot } from "./project-editor-path";

export function useWorkspaceFileBookmarks({
  items, kind, workspaceId, workspaceName, sessionId, onSetStatus, projectRoots,
}: {
  items: SidebarFileBookmark[];
  kind: SidebarFileBookmark["workspaceKind"] | null;
  workspaceId?: string | null;
  workspaceName?: string | null;
  sessionId: string | null;
  onSetStatus?: (file: SidebarFileBookmark, status: SidebarFileStatus | "none") => void;
  projectRoots?: readonly ProjectEditorRoot[];
}) {
  const byPath = useMemo(() => {
    const results = new Map<string, SidebarFileBookmark>();
    if (!kind) return results;
    for (const item of items) {
      if (item.workspaceKind !== kind) continue;
      if (projectRoots?.some(root => root.value === item.workspaceId)) {
        results.set(projectEditorPath(item.workspaceId, item.path), item);
      } else if (item.workspaceId === (workspaceId ?? (kind === "local" ? localFileWorkspaceId(item.path) : null))) {
        results.set(item.path, item);
      }
    }
    return results;
  }, [items, kind, projectRoots, workspaceId]);

  const getStatus = useCallback((key: string): SidebarFileStatus | null => {
    try {
      if (projectEditorTarget(key, projectRoots)) return byPath.get(key)?.status ?? null;
      const path = normalizeSidebarFilePath(key);
      return (projectRoots && workspaceId ? byPath.get(projectEditorPath(workspaceId, path)) : byPath.get(path))?.status ?? null;
    } catch { return null; }
  }, [byPath, projectRoots, workspaceId]);

  const setStatus = useCallback((key: string, status: SidebarFileStatus | "none") => {
    const target = projectEditorTarget(key, projectRoots);
    if (!target && isProjectEditorPath(key)) return;
    const id = target?.workspaceId ?? workspaceId ?? (kind === "local" ? localFileWorkspaceId(key) : null);
    if (!kind || !id || !onSetStatus) return;
    let path: string;
    try { path = normalizeSidebarFilePath(target?.path ?? key); }
    catch { return; }
    const existing = byPath.get(projectRoots ? projectEditorPath(id, path) : path);
    const timestamp = new Date().toISOString();
    onSetStatus(existing ?? {
      id: sidebarFileBookmarkId({ workspaceKind: kind, workspaceId: id, path }),
      workspaceKind: kind,
      workspaceId: id,
      workspaceName: target?.label ?? workspaceName ?? "Local files",
      path,
      status: "pinned",
      order: null,
      sourceSessionId: sessionId,
      available: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    }, status);
  }, [byPath, kind, onSetStatus, projectRoots, sessionId, workspaceId, workspaceName]);
  return { getStatus, setStatus };
}
