import { realpath, stat } from "node:fs/promises";
import type { LocalProject } from "@openpond/contracts";

export async function projectFolderHealth(path: string): Promise<"available" | "missing" | "review"> {
  try {
    if (!(await stat(path)).isDirectory()) return "missing";
    return await realpath(path) === path ? "available" : "review";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? "missing" : "review";
  }
}

export async function unavailableProjectFolders(projects: Iterable<LocalProject>) {
  const folders = new Set([...projects].flatMap(project => project.sourceFolders ?? [project.workspacePath]));
  const checked = await Promise.all([...folders].map(async path => [path, await projectFolderHealth(path)] as const));
  return checked.flatMap(([path, health]) => health === "available" ? [] : [path]);
}
