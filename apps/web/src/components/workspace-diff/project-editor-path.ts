export type ProjectEditorRoot = { value: string; label: string; folder: string };

const prefix = "openpond-project-file:/";
const absolutePath = /^(?:\/|[a-z]:\/)/i;

export function projectEditorPath(workspaceId: string, path: string): string {
  return `${prefix}${encodeURIComponent(workspaceId)}/${path}`;
}

export function projectEditorKey(root: ProjectEditorRoot, path: string): string | null {
  const target = projectEditorTarget(projectEditorPath(root.value, path), [root]);
  return target ? projectEditorPath(root.value, target.path) : null;
}

export function projectEditorRootForPath<T extends ProjectEditorRoot>(path: string, roots: readonly T[]): T | undefined {
  const absolute = path.replace(/\\/g, "/");
  if (!absolutePath.test(absolute)) return;
  return roots.filter(root => projectEditorKey(root, absolute)).sort((a, b) => b.folder.length - a.folder.length)[0];
}

export function isProjectEditorPath(path: string): boolean {
  return path.startsWith(prefix);
}

export function projectEditorTarget(key: string, roots: readonly ProjectEditorRoot[] | undefined) {
  if (!isProjectEditorPath(key)) return null;
  const separator = key.indexOf("/", prefix.length);
  if (separator < 0) return null;
  const encoded = key.slice(prefix.length, separator);
  const root = roots?.find(item => encodeURIComponent(item.value) === encoded);
  if (!root) return null;
  const folder = root.folder.replace(/\\/g, "/").replace(/\/$/, "");
  let path = key.slice(separator + 1).replace(/\\/g, "/");
  if (absolutePath.test(path)) {
    const prefix = `${folder}/`;
    const contained = /^[a-z]:\//i.test(prefix) ? path.toLowerCase().startsWith(prefix.toLowerCase()) : path.startsWith(prefix);
    if (!contained) return null;
    path = path.slice(prefix.length);
  }
  return path && !path.split("/").includes("..") ? { workspaceId: root.value, path, label: root.label, folder } : null;
}

export function projectEditorFullPath(target: NonNullable<ReturnType<typeof projectEditorTarget>>): string {
  return `${target.folder}/${target.path}`;
}
