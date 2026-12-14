import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Check, ChevronDown, Code2, Columns2, FlaskConical, Focus, MessageSquare, Maximize2, Pencil, Plus, RotateCcw, Save, Trash2, Undo2, X } from "../../icons";
import { useAppToast } from "../../../app/AppToastContext";
import { CreationDialog } from "../../dialogs/CreationDialog";
import { workspaceLayoutStore } from "./layout-store";
import type { WorkspaceLayout } from "./layout-record";
import "../../../styles/workspace/layout-menu.css";

export type { WorkspaceLayout } from "./layout-record";

// Layouts saved before the switcher have geometry but no preset name.
export function baseArrangement(layout: WorkspaceLayout | null) {
  if (layout?.arrangement) return layout.arrangement;
  const panels = layout?.geometry.panels;
  if (panels?.editor && panels.files && panels.terminal) return "Develop";
  if (panels?.results && panels.datasets && panels.graders) return "Research";
  return "Chat";
}

export function useWorkspaceLayouts(scope: string) {
  const store = useMemo(() => workspaceLayoutStore(scope), [scope]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const toast = useAppToast();
  useEffect(() => {
    if (state.error) toast?.(state.error, "error");
  }, [state.error, toast]);
  return { ...store, ...state, canUndo: !!state.undo, undo: store.undo };
}

const presets = ["Chat", "Research", "Develop"] as const;
const icons = { Chat: MessageSquare, Research: FlaskConical, Develop: Code2 };

type Edit = { kind: "new" } | { kind: "rename" | "remove" | "replace"; id: string };

export function WorkspaceLayoutMenu({ layouts, onApply, onPreset, onColumns, focused, onFocus, children }: {
  layouts: ReturnType<typeof useWorkspaceLayouts>;
  onApply: (layout: WorkspaceLayout | null) => void;
  onColumns: () => void;
  onPreset: (name: "Chat" | "Research" | "Develop") => void;
  focused: boolean;
  onFocus: () => void;
  children?: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState("");
  const [expanded, setExpanded] = useState(false);
  const selected = edit && edit.kind !== "new" ? layouts.named.find(item => item.id === edit.id) : null;
  useEffect(() => {
    const node = menu.current;
    if (!node) return;
    const toggle = () => {
      const open = node.matches(":popover-open");
      setExpanded(open);
      if (open) node.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    };
    node.addEventListener("toggle", toggle);
    return () => node.removeEventListener("toggle", toggle);
  }, []);
  function editLayout(next: Edit, initialName = "") {
    close();
    setName(initialName);
    setEdit(next);
  }
  const title = edit && { new: "Save current layout", rename: "Rename layout", replace: "Update layout", remove: "Delete layout" }[edit.kind];
  function close() {
    menu.current?.hidePopover();
    trigger.current?.focus();
  }
  function apply(layout: WorkspaceLayout | null | undefined) {
    if (layout === undefined) return;
    close();
    onApply(layout);
  }
  const current = baseArrangement(layouts.current);
  const Icon = icons[current];
  const next = presets[(presets.indexOf(current) + 1) % presets.length]!;
  const cycleLabel = `${current} arrangement. Switch to ${next}`;
  return <div className="workspace-command-anchor workspace-arrangement">
    <button type="button" className="workspace-action-button workspace-command-trigger app-tooltip"
      aria-label={cycleLabel} data-tooltip={cycleLabel} data-tooltip-placement="bottom" disabled={!layouts.ready}
      onClick={() => onPreset(next)}><Icon size={17} aria-hidden /></button>
    <button type="button" ref={trigger} className="workspace-action-button workspace-command-trigger app-tooltip"
      aria-label="Layout" data-tooltip={expanded ? undefined : "Layout"} data-tooltip-placement="bottom" aria-haspopup="dialog" aria-expanded={expanded}
      onClick={() => {
        const node = menu.current;
        const anchor = trigger.current?.getBoundingClientRect();
        if (!node || !anchor) return;
        if (node.matches(":popover-open")) return close();
        node.style.setProperty("--workspace-menu-left", Math.max(8, Math.min(anchor.left, window.innerWidth - 296)) + "px");
        node.style.setProperty("--workspace-menu-top", anchor.bottom + 4 + "px");
        node.showPopover();
      }}><ChevronDown size={13} aria-hidden /></button>
    <div ref={menu} popover="auto" role="dialog" aria-label="Workspace layout"
      className="workspace-command-menu workspace-layout-menu"
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}>
        <button type="button" aria-pressed={focused} onClick={() => { close(); onFocus(); }}>
          {focused ? <Maximize2 /> : <Focus />}{focused ? "Restore from Focus" : "Focus active panel"}
        </button>
        {children}
        <button type="button" title="Keep Chat full height and distribute open tools across the side columns"
          onClick={() => { close(); onColumns(); }}><Columns2 />Arrange around Chat</button>
        <h3>Arrangements</h3>
        {presets.map(preset => {
          const PresetIcon = icons[preset];
          return <button key={preset} type="button" aria-pressed={current === preset}
            onClick={() => { close(); onPreset(preset); }}>
            <PresetIcon aria-hidden />{preset}
            {current === preset && <Check className="workspace-arrangement-check" aria-hidden />}
          </button>;
        })}
        <h3>Saved layouts</h3>
        {layouts.named.map(item => <div key={item.id} className="workspace-layout-row">
          <button type="button" title={item.name} onClick={() => apply(layouts.restore(item.id))}><span>{item.name}</span></button>
          <button type="button" title="Update from current layout" aria-label={`Update ${item.name}`}
            disabled={!layouts.current} onClick={() => editLayout({ kind: "replace", id: item.id })}><Save /></button>
          <button type="button" title="Rename" aria-label={`Rename ${item.name}`} onClick={() => {
            editLayout({ kind: "rename", id: item.id }, item.name);
          }}><Pencil /></button>
          <button type="button" title="Delete" aria-label={`Delete ${item.name}`} onClick={() => editLayout({ kind: "remove", id: item.id })}><Trash2 /></button>
        </div>)}
        <button type="button" disabled={!layouts.current} onClick={() => { editLayout({ kind: "new" }); }}>
          <Plus />Save current layout
        </button>
        <button type="button" disabled={!layouts.current} onClick={() => apply(layouts.reset())}><RotateCcw />Reset layout</button>
        {layouts.canUndo && <button type="button" onClick={() => apply(layouts.undo())}><Undo2 />Restore previous arrangement</button>}
    </div>
    {edit && title && (edit.kind === "new" || selected) && <CreationDialog ariaLabel={title} className="git-dialog layout-edit-dialog" onClose={() => setEdit(null)}>
      <form onSubmit={event => {
        event.preventDefault();
        const done = edit.kind === "new" ? layouts.saveAs(name) :
          edit.kind === "rename" ? layouts.rename(edit.id, name) :
          edit.kind === "replace" ? layouts.replace(edit.id) : layouts.remove(edit.id);
        if (done) setEdit(null);
      }}>
        <button className="git-dialog-close" type="button" aria-label="Close layout dialog" onClick={() => setEdit(null)}><X size={16} /></button>
        <h2>{title}</h2>
        {edit.kind === "replace" ? <p>Update “{selected?.name}” with the current arrangement?</p> :
          edit.kind === "remove" ? <p>Delete “{selected?.name}” from saved layouts?</p> :
          <label>Layout name<input data-autofocus required maxLength={64} value={name} onChange={event => setName(event.target.value)} /></label>}
        <footer>
          <button type="button" className="git-dialog-secondary" onClick={() => setEdit(null)}>Cancel</button>
          <button type="submit" className={edit.kind === "remove" ? "git-dialog-primary danger" : "git-dialog-primary"} disabled={(edit.kind === "new" || edit.kind === "rename") && !name.trim()}>{edit.kind === "remove" ? "Delete" : "Save"}</button>
        </footer>
      </form>
    </CreationDialog>}
  </div>;
}
