import { createContext, useEffect, useMemo, type ReactNode } from "react";
import type * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";

type Document = {
  path: string;
  model: monaco.editor.ITextModel;
  view: monaco.editor.ICodeEditorViewState | null;
  attached: boolean;
};

// The draft owner still controls content and saving. Keep Monaco's undo stack,
// selection and scroll only for tabs that remain open in this editor.
function createDocuments() {
  const entries = new Map<string, Document>();
  const roots = new Map<string, string>();
  let paths = new Set<string>();
  let mounted = true;
  function prune() {
    for (const [key, entry] of entries) {
      if (entry.attached || (mounted && paths.has(entry.path))) continue;
      entry.model.dispose();
      entries.delete(key);
    }
  }
  return {
    root(scope: string) {
      if (!roots.has(scope)) roots.set(scope, crypto.randomUUID());
      return roots.get(scope)!;
    },
    attach(key: string, path: string, create: () => monaco.editor.ITextModel) {
      const entry = entries.get(key) ?? { path, model: create(), view: null, attached: false };
      entry.attached = true;
      entries.set(key, entry);
      return entry;
    },
    detach(key: string, view: monaco.editor.ICodeEditorViewState | null) {
      const entry = entries.get(key);
      if (!entry) return;
      entry.attached = false;
      entry.view = view;
      prune();
    },
    retain(open: readonly string[]) {
      mounted = true;
      paths = new Set(open);
      prune();
    },
    dispose() {
      mounted = false;
      prune();
    },
  };
}

export const EditorDocuments = createContext<ReturnType<typeof createDocuments> | null>(null);

export function EditorDocumentProvider({ owner, paths, children }: {
  owner: string;
  paths: readonly string[];
  children: ReactNode;
}) {
  const documents = useMemo(createDocuments, [owner]);
  useEffect(() => () => documents.dispose(), [documents]);
  useEffect(() => { documents.retain(paths); }, [documents, paths]);
  return <EditorDocuments.Provider value={documents}>{children}</EditorDocuments.Provider>;
}
