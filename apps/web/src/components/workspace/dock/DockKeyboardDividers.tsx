import { useLayoutEffect } from "react";
import { useWorkspaceDock } from "./workspace-dock-context";
import { isWorkspaceTool, workspaceTool } from "./workspace-tools";

// Dockview owns the divider DOM. Use its public group sizing API for keyboard
// input so pointer and keyboard changes share constraints and persistence.
export function DockKeyboardDividers() {
  const dock = useWorkspaceDock();
  useLayoutEffect(() => {
    const root = dock.viewport.current;
    if (!root) return;
    function adjacent(divider: HTMLElement) {
      const rect = divider.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const vertical = rect.height > rect.width;
      let nearest = Infinity;
      let before: (typeof dock.groups)[number] | undefined;
      for (const group of dock.groups) {
        const box = group.element.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        const overlaps = vertical ? box.bottom > rect.top && box.top < rect.bottom
          : box.right > rect.left && box.left < rect.right;
        const distance = vertical ? Math.abs(box.right - rect.left) : Math.abs(box.bottom - rect.top);
        if (overlaps && distance < nearest) {
          nearest = distance;
          before = group;
        }
      }
      if (before && nearest < 24) return { before, vertical };
    }
    const sync = () => {
      for (const divider of root.querySelectorAll<HTMLElement>(".dv-sash")) {
        const target = adjacent(divider);
        divider.tabIndex = target ? 0 : -1;
        if (!target) continue;
        const { before, vertical } = target;
        const tool = before.activePanel?.id;
        const name = tool && isWorkspaceTool(tool) ? workspaceTool(tool).label : "panel";
        const pixels = Math.round(vertical ? before.api.width : before.api.height);
        divider.setAttribute("role", "separator");
        divider.setAttribute("aria-label", `Resize ${name}`);
        divider.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
        divider.setAttribute("aria-valuemin", "0");
        divider.setAttribute("aria-valuemax", String(vertical ? root.clientWidth : root.clientHeight));
        divider.setAttribute("aria-valuenow", String(pixels));
        divider.setAttribute("aria-valuetext", pixels + " pixels");
      }
    };
    const resize = (event: KeyboardEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.matches(".dv-sash")) return;
      const target = adjacent(event.target);
      if (!target) return;
      const { before, vertical } = target;
      const decrease = vertical ? "ArrowLeft" : "ArrowUp";
      const increase = vertical ? "ArrowRight" : "ArrowDown";
      if (event.key !== decrease && event.key !== increase) return;
      event.preventDefault();
      event.stopPropagation();
      dock.resize(before.id, vertical ? "width" : "height", (event.key === decrease ? -1 : 1) * (event.shiftKey ? 48 : 12));
    };
    const observer = new ResizeObserver(sync);
    for (const group of dock.groups) observer.observe(group.element);
    sync();
    root.addEventListener("keydown", resize);
    return () => {
      observer.disconnect();
      root.removeEventListener("keydown", resize);
    };
  }, [dock]);
  return null;
}
