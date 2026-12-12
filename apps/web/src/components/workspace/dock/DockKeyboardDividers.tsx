import { useLayoutEffect, useRef } from "react";
import { useWorkspaceDock } from "./workspace-dock-context";
import { isWorkspaceTool, workspaceTool } from "./workspace-tools";

// Dockview owns the divider DOM. Use its public group sizing API for keyboard
// input so pointer and keyboard changes share constraints and persistence.
export function DockKeyboardDividers() {
  const { dockview, resize, viewport } = useWorkspaceDock();
  const resizeGroup = useRef(resize);
  resizeGroup.current = resize;

  useLayoutEffect(() => {
    const root = viewport.current;
    if (!root || !dockview) return;
    const groupBounds = () => dockview.groups.map(group => ({ group, box: group.element.getBoundingClientRect() }));
    function adjacent(divider: HTMLElement, groups: ReturnType<typeof groupBounds>) {
      const rect = divider.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const vertical = rect.height > rect.width;
      let nearest = Infinity;
      let before: (typeof groups)[number]["group"] | undefined;
      for (const { group, box } of groups) {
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
    const syncSeparators = () => {
      const sashes = root.querySelectorAll<HTMLElement>(".dv-sash");
      if (!sashes.length) return;
      const groups = groupBounds();
      const width = root.clientWidth;
      const height = root.clientHeight;
      // Read every sash and group before writing attributes so the next
      // divider does not force layout again.
      const separators = Array.from(sashes, divider => ({ divider, target: adjacent(divider, groups) }));
      for (const { divider, target } of separators) {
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
        divider.setAttribute("aria-valuemax", String(vertical ? width : height));
        divider.setAttribute("aria-valuenow", String(pixels));
        divider.setAttribute("aria-valuetext", pixels + " pixels");
      }
    };
    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        syncSeparators();
      });
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      if (!(event.target instanceof HTMLElement) || !event.target.matches(".dv-sash")) return;
      const target = adjacent(event.target, groupBounds());
      if (!target) return;
      const { before, vertical } = target;
      const decrease = vertical ? "ArrowLeft" : "ArrowUp";
      const increase = vertical ? "ArrowRight" : "ArrowDown";
      if (event.key !== decrease && event.key !== increase) return;
      event.preventDefault();
      event.stopPropagation();
      resizeGroup.current(before.id, vertical ? "width" : "height", (event.key === decrease ? -1 : 1) * (event.shiftKey ? 48 : 12));
      schedule();
    };
    const layout = dockview.onDidLayoutChange(({ reasons }) => {
      if (reasons.has("geometry") || reasons.has("structure") || reasons.has("activePanel")) schedule();
    });
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    schedule();
    root.addEventListener("keydown", handleKey);
    return () => {
      layout.dispose();
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      root.removeEventListener("keydown", handleKey);
    };
  }, [dockview, viewport]);
  return null;
}
