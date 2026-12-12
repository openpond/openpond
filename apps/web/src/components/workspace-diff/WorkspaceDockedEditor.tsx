import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { PanelLeft } from "lucide-react";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";

export function WorkspaceEditorSidebarToggle({ open, sidebarId, buttonRef, toggle }: {
  open: boolean; sidebarId: string; buttonRef: RefObject<HTMLButtonElement | null>; toggle: () => void;
}) {
  const label = open ? "Hide file sidebar" : "Show file sidebar";
  return <button type="button" ref={buttonRef} className="workspace-action-button"
    aria-controls={sidebarId} aria-expanded={open} aria-label={label} title={label} onClick={() => {
      toggle();
      requestAnimationFrame(() => buttonRef.current?.focus());
    }}><PanelLeft size={15} aria-hidden="true" /></button>;
}

const minimumSidebarWidth = 120;
const maximumSidebarWidth = 520;
const collapseBelow = 70;

export function useEditorViewPreference(name: "word-wrap" | "markdown-reader", fallback: boolean, persist: boolean) {
  const key = `openpond.editor-view:${name}`;
  const [value, setValue] = useState(() => {
    if (persist) try {
      const stored = window.localStorage.getItem(key);
      if (stored !== null) return stored === "true";
    } catch { /* Use the Editor default when storage is unavailable. */ }
    return fallback;
  });
  useEffect(() => {
    if (persist) try { window.localStorage.setItem(key, String(value)); } catch { /* Keep the current value. */ }
  }, [key, persist, value]);
  return [value, setValue] as const;
}

export function WorkspaceDockedEditor({ visible, sidebar, sidebarId, sidebarOpen, onSidebarOpenChange, tabStrip, children, onSearch }: {
  visible: boolean;
  sidebar: ReactNode;
  sidebarId: string;
  sidebarOpen: boolean;
  onSidebarOpenChange: (open: boolean) => void;
  tabStrip: ReactNode;
  children: ReactNode;
  onSearch: () => void;
}) {
  const sidebarElement = useRef<HTMLDivElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>();
  const drag = useRef<AbortController | null>(null);
  useEffect(() => () => drag.current?.abort(), []);
  const currentWidth = () => sidebarElement.current?.offsetWidth || sidebarWidth || 220;

  function resize(width: number) {
    if (width < collapseBelow) {
      onSidebarOpenChange(false);
      return;
    }
    setSidebarWidth(Math.min(maximumSidebarWidth, Math.max(minimumSidebarWidth, width)));
    onSidebarOpenChange(true);
  }

  return <WorkspaceFrame panel="editor" className="workspace-diff-panel workspace-editor-panel"
    aria-label="Editor" hidden={!visible} inert={!visible}
    data-files-open={sidebarOpen || undefined}
    style={sidebarWidth === undefined ? undefined : { "--editor-sidebar-width": `${sidebarWidth}px` } as CSSProperties}
    onKeyDownCapture={event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "p") return;
      event.preventDefault();
      event.stopPropagation();
      onSearch();
    }}>
    <div ref={sidebarElement} id={sidebarId} className="workspace-editor-sidebar" hidden={!sidebarOpen}>{sidebar}</div>
    <div className="workspace-editor-sidebar-divider" role="separator" tabIndex={0}
      aria-label="File sidebar divider" aria-orientation="vertical" aria-controls={sidebarId}
      aria-valuemin={0} aria-valuemax={maximumSidebarWidth} aria-valuenow={sidebarOpen ? sidebarWidth ?? 220 : 0}
      aria-valuetext={sidebarOpen ? "Expanded" : "Collapsed"}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        const { clientX: start, pointerId } = event;
        const width = sidebarOpen ? currentWidth() : 0;
        const direction = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
        drag.current?.abort();
        const controller = new AbortController();
        drag.current = controller;
        const options = { signal: controller.signal, capture: true };
        let moved = false;
        const finish = (pointer: PointerEvent) => {
          if (pointer.pointerId !== pointerId) return;
          if (pointer.type === "pointerup" && !moved) onSidebarOpenChange(!sidebarOpen);
          controller.abort();
        };
        window.addEventListener("pointermove", pointer => {
          if (pointer.pointerId !== pointerId) return;
          const delta = (pointer.clientX - start) * direction;
          if (!moved && Math.abs(delta) < 4) return;
          moved = true;
          const next = width + delta;
          if (width && next < collapseBelow) setSidebarWidth(width);
          resize(next);
        }, options);
        window.addEventListener("pointerup", finish, options);
        window.addEventListener("pointercancel", finish, options);
        window.addEventListener("blur", () => controller.abort(), options);
      }}
      onKeyDown={event => {
        if (!["Enter", " ", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        if (event.key === "Enter" || event.key === " ") onSidebarOpenChange(!sidebarOpen);
        else if (event.key === "Home") onSidebarOpenChange(false);
        else if (event.key === "End") resize(maximumSidebarWidth);
        else {
          const growKey = getComputedStyle(event.currentTarget).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
          if (!sidebarOpen && event.key === growKey) onSidebarOpenChange(true);
          else if (sidebarOpen && event.key !== growKey && currentWidth() <= minimumSidebarWidth)
            onSidebarOpenChange(false);
          else if (sidebarOpen) resize(currentWidth() + (event.key === growKey ? 24 : -24));
        }
      }} />
    <div className="workspace-editor-content">
      {tabStrip}
      {children}
    </div>
  </WorkspaceFrame>;
}
