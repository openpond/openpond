import { createContext, useEffect, useMemo, type ReactNode } from "react";
import type * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";

type Document = {
  model: monaco.editor.ITextModel;
  views: Map<string, monaco.editor.ICodeEditorViewState>;
  attachments: number;
  applying: boolean;
  changeVersion?: number;
};

export function editorDocumentKey(scope: string, path: string): string {
  return JSON.stringify([scope, path]);
}

// The draft owner still controls content and saving. Keep Monaco's undo stack,
// selection and scroll only for tabs that remain open in this editor.
function createDocuments() {
  const entries = new Map<string, Document>();
  let retained = new Set<string>();
  let mounted = true;
  function prune() {
    for (const [key, entry] of entries) {
      if (entry.attachments || (mounted && retained.has(key))) continue;
      entry.model.dispose();
      entries.delete(key);
    }
  }
  return {
    attach(key: string, viewId: string, create: () => monaco.editor.ITextModel) {
      const entry = entries.get(key) ?? { model: create(), views: new Map<string, monaco.editor.ICodeEditorViewState>(), attachments: 0, applying: false };
      entry.attachments++;
      entries.set(key, entry);
      return { model: entry.model, view: entry.views.get(viewId) };
    },
    detach(key: string, viewId: string, view: monaco.editor.ICodeEditorViewState | null) {
      const entry = entries.get(key);
      if (!entry) return;
      entry.attachments--;
      if (view) entry.views.set(viewId, view);
      prune();
    },
    takesChange(key: string, version: number) {
      const entry = entries.get(key);
      if (!entry || entry.applying || entry.changeVersion === version) return false;
      entry.changeVersion = version;
      return true;
    },
    applyValue(key: string, value: string) {
      const entry = entries.get(key);
      if (!entry || entry.model.getValue() === value) return;
      entry.applying = true;
      try { entry.model.setValue(value); }
      finally { entry.applying = false; }
    },
    retain(open: readonly string[]) {
      mounted = true;
      retained = new Set(open);
      prune();
    },
    dispose() {
      mounted = false;
      prune();
    },
  };
}

export const EditorDocuments = createContext<ReturnType<typeof createDocuments> | null>(null);

export function EditorDocumentProvider({ owner, documentKeys, children }: {
  owner: string;
  documentKeys: readonly string[];
  children: ReactNode;
}) {
  const documents = useMemo(createDocuments, [owner]);
  useEffect(() => () => documents.dispose(), [documents]);
  useEffect(() => { documents.retain(documentKeys); }, [documents, documentKeys]);
  return <EditorDocuments.Provider value={documents}>{children}</EditorDocuments.Provider>;
}
