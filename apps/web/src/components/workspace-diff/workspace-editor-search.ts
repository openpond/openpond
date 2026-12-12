import { api, type ClientConnection } from "../../api";
import { cleanChatFileReference } from "../../lib/chat-file-links";
import { projectEditorKey, projectEditorTarget, type ProjectEditorRoot } from "./project-editor-path";
import { normalizeWorkspaceDiffPath } from "./workspace-diff-panel-model";

export function filterEditorFiles(paths: string[], search: string, projectFolder?: string): string[] {
  const query = normalizeWorkspaceDiffPath(cleanChatFileReference(search), projectFolder, true).toLowerCase();
  if (!query) return paths;
  const matches = paths.filter(path => path.toLowerCase().includes(query));
  const exact = matches.find(path => path.toLowerCase() === query);
  return exact ? [exact, ...matches.filter(path => path !== exact)] : matches;
}

export async function resolveScopedEditorFile(connection: ClientConnection, root: ProjectEditorRoot, value: string): Promise<string> {
  const path = normalizeWorkspaceDiffPath(cleanChatFileReference(value));
  const key = projectEditorKey(root, path);
  const target = key && projectEditorTarget(key, [root]);
  if (!target) throw new Error("Choose a file inside the selected project folder.");
  const resolved = await api.resolveWorkspaceFile(connection, root.value, target.path);
  if (resolved.status === "resolved" && resolved.kind === "file") return resolved.path;
  if (resolved.status === "ambiguous") throw new Error("More than one file matches. Enter its path from the project folder.");
  throw new Error("No file found in the selected project folder.");
}
