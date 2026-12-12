import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Maximize2, Minimize2, MoreHorizontal } from "../../icons";
import { DropdownSelect } from "../../DropdownSelect";
import { dockPositions, isConsoleTool, isWorkspaceTool, workspaceTool, type WorkspaceToolId } from "./workspace-tools";
import type { DockTarget } from "./dock-placement";
import type { DockRailSide } from "./layout-record";
import { useWorkspaceDock } from "./workspace-dock-context";
import "../../../styles/workspace/dock-menu.css";

export function RailInsertion({ side, id, after }: { side: DockRailSide; id?: WorkspaceToolId; after: boolean }) {
  const rail = document.querySelector(`[data-workspace-rail="${side}"]`);
  const shortcut = id ? rail?.querySelector(`[data-workspace-shortcut="${id}"]`) : undefined;
  const bounds = (shortcut ?? rail)?.getBoundingClientRect();
  return bounds ? createPortal(<div className="workspace-rail-insertion" aria-hidden
    style={{ left: bounds.left + (shortcut ? 0 : 4), top: shortcut && after ? bounds.bottom : bounds.top + (shortcut ? 0 : 8), width: bounds.width - (shortcut ? 0 : 8) }} />, document.body) : null;
}

export function DockContextMenu() {
  const dock = useWorkspaceDock();
  const state = dock.menuState;
  const [local, setLocal] = useState("");
  const [section, setSection] = useState<"workspace" | "group">("workspace");
  const popover = useRef<HTMLDivElement>(null);
  const [moves, setMoves] = useState<{ target: DockTarget; label: string; allowed: boolean }[]>([]);
  // Feasibility uses an offscreen Dockview. Measure only after commit and
  // only while the selected destination or the grid geometry changes.
  useLayoutEffect(() => {
    if (!state || state === "customize" || workspaceTool(state.id).launcher) return;
    setMoves(dockPositions
      .filter(([position]) => section !== "group" || !position.includes("-"))
      .map(([position, label]) => {
        const target = { position, group: section === "group" ? local : undefined };
        return { target, label, allowed: dock.canPlace(state.id, target) };
      }));
  }, [state, section, local, dock.revision]);
  useLayoutEffect(() => {
    if (!state || !popover.current) return;
    const element = popover.current;
    setLocal(state === "customize" ? "" : state.group ?? "");
    setSection("workspace");
    if (!element.matches(":popover-open")) element.showPopover();
    if (state !== "customize") {
      const position = () => {
        const bounds = state.origin.getBoundingClientRect();
        const height = Math.min(element.scrollHeight + 2, window.innerHeight - 16);
        const top = state.y + height <= window.innerHeight - 8 ? state.y
          : Math.min(state.y, bounds.top - 4, window.innerHeight - 8) - height;
        element.style.setProperty("--workspace-menu-left", Math.max(8, Math.min(state.x, window.innerWidth - element.offsetWidth - 8)) + "px");
        element.style.setProperty("--workspace-menu-top", Math.max(8, top) + "px");
      };
      position();
      const observer = new ResizeObserver(position);
      observer.observe(element);
      window.addEventListener("resize", position);
      element.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
      return () => { observer.disconnect(); window.removeEventListener("resize", position); };
    }
    element.querySelector<HTMLElement>("button, input")?.focus();

  }, [state]);
  if (!state) return null;
  if (state === "customize") return <div className="workspace-command-menu workspace-dock-menu" popover="auto" ref={popover}
    role="dialog" aria-label="Customize tool rails" onToggle={event => { if (event.newState === "closed") dock.dismissMenu(); }}>
    <h3>Customize tool rails</h3>
    {dock.tools.map(id => <div className="workspace-shortcut-preference" key={id}>
      <label><input type="checkbox" checked={dock.pinned(id)} disabled={isConsoleTool(id)}
        onChange={event => dock.setShortcut(id, event.currentTarget.checked)} />{workspaceTool(id).label}</label>
      <button type="button" onClick={() => dock.moveShortcutToRail(id, dock.railSide(id) === "left" ? "right" : "left")}
        aria-label={`Move ${workspaceTool(id).label} to ${dock.railSide(id) === "left" ? "right" : "left"} rail`}>{dock.railSide(id) === "left" ? "←" : "→"}</button>
      <button type="button" aria-label={`Move ${workspaceTool(id).label} shortcut up`} disabled={!dock.canMoveShortcut(id, -1)} onClick={() => dock.moveShortcut(id, -1)}><ArrowUp /></button>
      <button type="button" aria-label={`Move ${workspaceTool(id).label} shortcut down`} disabled={!dock.canMoveShortcut(id, 1)} onClick={() => dock.moveShortcut(id, 1)}><ArrowDown /></button>
    </div>)}
    <button type="button" onClick={dock.showAll}>Show all tools</button>
    <button type="button" onClick={dock.dismissMenu}>Done</button>
  </div>;
  const { id, origin } = state;
  const name = workspaceTool(id).label;
  const activeGroup = dock.groups.find(item => item.id === state.group || (!state.group && item.panels.some(panel => panel.id === id)));
  const run = (action: () => void) => {
    dock.dismissMenu();
    if (origin.isConnected) origin.focus({ preventScroll: true });
    action();
  };
  return <div className="workspace-command-menu workspace-dock-menu" ref={popover} popover="auto" role="dialog" aria-label={`${name} commands`}
    onToggle={event => { if (event.newState === "closed") dock.dismissMenu(); }}
    onKeyDown={event => {
      if (event.defaultPrevented || (event.target as HTMLElement).closest(".dropdown-select")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dock.dismissMenu();
        origin.focus({ preventScroll: true });
      }
      const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (!delta) return;
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      event.preventDefault();
      items[(index + delta + items.length) % items.length]?.focus();
    }}>
    <button type="button" onClick={() => run(() => dock.isOpen(id) ? dock.close(id) : dock.open(id))}>{dock.isOpen(id) ? `Hide ${name}` : `Open ${name}`}</button>
    {!workspaceTool(id).launcher ? <>
      {dock.isOpen(id) ? <>
        {activeGroup && activeGroup.panels.length > 1 &&
          <button type="button" onClick={() => run(() => dock.separateCard(id))}>Separate card</button>}
        <button type="button" onClick={() => run(() => dock.toggleFocus(id))}>
          {dock.focused ? <Minimize2 size={14} /> : <Maximize2 size={14} />}{dock.focused ? "Restore layout" : `Maximize ${name}`}
        </button>
      </> : null}
      <div className="workspace-dock-destination">Move to
        <DropdownSelect compact label="Placement group" value={section === "group" ? local : ""}
          options={[{ value: "", label: "Workspace" }, ...dock.groups.map(item => {
            const active = item.activePanel?.id;
            return { value: item.id, label: active && isWorkspaceTool(active) ? workspaceTool(active).label : "Empty group" };
          })]}
          onChange={value => { setLocal(value); setSection(value ? "group" : "workspace"); }} />
      </div>
      <div className="workspace-dock-moves" data-local={section === "group"}>
        {moves.map(({ target, label, allowed }) =>
          <button type="button" key={target.position} data-position={target.position} disabled={!allowed}
            title={allowed ? dock.destination(target) : "Insufficient space for the minimum panel size"}
            onClick={() => run(() => { dock.applyPlacement(id, target); })}>{target.position === "center" ? "Add tab" : label}</button>)}
      </div>
      {moves.some(move => !move.allowed) && <small role="status">Dimmed positions cannot fit the minimum panel sizes.</small>}
      {activeGroup && dock.groups.length > 1 ? <div className="workspace-dock-resize">
        {(["width", "height"] as const).flatMap(axis => [-24, 24].map(delta => <button type="button" key={`${axis}${delta}`}
          onClick={() => dock.resize(activeGroup.id, axis, delta)}>{delta < 0 ? "Decrease" : "Increase"} {axis}</button>))}
      </div> : null}
      <button type="button" onClick={() => run(() => dock.resetPosition(id))}>Reset position</button>
    </> : null}
    {!isConsoleTool(id) && <button type="button" onClick={() => run(() => dock.pin(id))}>{dock.pinned(id) ? "Unpin shortcut" : "Pin shortcut"}</button>}
    <button type="button" onClick={() => run(() => dock.moveShortcutToRail(id, dock.railSide(id) === "left" ? "right" : "left"))}>
      Move shortcut to {dock.railSide(id) === "left" ? "right" : "left"} rail
    </button>
    <button type="button" onClick={dock.openCustomize}><MoreHorizontal size={14} />Customize tool rails…</button>
  </div>;
}
