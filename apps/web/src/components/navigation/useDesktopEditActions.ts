import { useState } from "react";
import { useAppToast } from "../../app/AppToastContext";
import { copyToClipboard } from "../../lib/clipboard";
import type { ToolbarAction } from "../workspace/ui/WorkspaceFrame";

type EditTarget = { element: HTMLElement | null; range: Range | null };
const initialTarget: EditTarget = { element: null, range: null };

export function useDesktopEditActions() {
  const [target, setTarget] = useState(initialTarget);
  const toast = useAppToast();

  function remember(previous: EventTarget | null) {
    if (previous instanceof HTMLElement && previous.closest(".workspace-command-menu, .workspace-command-trigger")) return;
    const input = previous instanceof HTMLInputElement && previous.type !== "password" && previous.selectionStart !== null
      ? previous : previous instanceof HTMLTextAreaElement ? previous : null;
    const editable = previous instanceof HTMLElement && previous.isContentEditable
      ? previous.closest<HTMLElement>("[contenteditable]") : null;
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    setTarget({ element: input && !input.disabled ? input : editable, range });
  }

  const field = target.element instanceof HTMLInputElement || target.element instanceof HTMLTextAreaElement ? target.element : null;
  const canEdit = Boolean(target.element && !field?.readOnly);
  const hasSelection = field ? field.selectionStart !== field.selectionEnd : Boolean(target.range && !target.range.collapsed);

  function restore() {
    if (target.element?.isConnected) target.element.focus({ preventScroll: true });
    if (!field && target.range?.commonAncestorContainer.isConnected) {
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(target.range);
    }
  }

  async function paste() {
    restore();
    try {
      const text = await navigator.clipboard.readText();
      if (target.element?.isConnected && document.activeElement === target.element) document.execCommand("insertText", false, text);
    } catch {
      toast?.("Could not read the clipboard", "error");
    }
  }

  async function copy() {
    restore();
    const text = field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : document.getSelection()?.toString();
    if (text && !await copyToClipboard(text)) toast?.("Could not copy the selection", "error");
  }

  function edit(command: string) {
    restore();
    document.execCommand(command);
  }

  const actions: ToolbarAction[] = [
    { id: "undo", label: "Undo", disabled: !canEdit, action: () => edit("undo") },
    { id: "redo", label: "Redo", disabled: !canEdit, action: () => edit("redo") },
    { id: "cut", label: "Cut", disabled: !canEdit || !hasSelection, action: () => edit("cut") },
    { id: "copy", label: "Copy", disabled: !hasSelection, action: () => void copy() },
    { id: "paste", label: "Paste", disabled: !canEdit, action: () => void paste() },
    { id: "select-all", label: "Select all", action: () => edit("selectAll") },
  ];
  return { remember, actions };
}
