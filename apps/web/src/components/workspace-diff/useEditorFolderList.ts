import { useState } from "react";

function readFolders(key: string): string[] | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return Array.isArray(stored) && stored.every(folder => typeof folder === "string") ? stored : null;
  } catch {
    return null;
  }
}

export function useEditorFolderList(owner: string, defaultFolder?: string) {
  const key = `openpond.editor-folders.v1:${owner}`;
  const [saved, setSaved] = useState(() => ({ key, folders: readFolders(key) }));
  const folders = (saved.key === key ? saved.folders : readFolders(key)) ?? (defaultFolder ? [defaultFolder] : []);
  return {
    folders,
    change(value: string, action: "add" | "remove") {
      const next = action === "add" ? [...new Set([...folders, value])] : folders.filter(folder => folder !== value);
      setSaved({ key, folders: next });
      try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep this window’s current folder list. */ }
      return next;
    },
  };
}
