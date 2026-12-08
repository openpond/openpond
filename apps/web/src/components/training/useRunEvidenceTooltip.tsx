import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";

/** Matches the shell's floating evidence popovers, for both SVG and HTML controls. */
export function useRunEvidenceTooltip(content: ReactNode, topLayer = false) {
  const id = useId();
  const tip = useRef<HTMLElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const show = (event: SyntheticEvent<Element>) => {
    setAnchor(event.currentTarget.getBoundingClientRect());
  };
  useLayoutEffect(() => {
    const element = tip.current;
    if (!anchor || !element) return;
    if (topLayer) element.showPopover();
    const { width, height } = element.getBoundingClientRect();
    const above = anchor.top - 8 - height;
    element.style.left = `${Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12))}px`;
    element.style.top = `${above >= 12 ? above : Math.max(12, Math.min(anchor.bottom + 8, window.innerHeight - height - 12))}px`;
  }, [anchor, content, topLayer]);
  useEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key);
    };
  }, [anchor]);
  return {
    hideTooltip: () => setAnchor(null),
    triggerProps: {
      "aria-describedby": anchor ? id : undefined,
      onPointerEnter: show,
      onPointerLeave: () => setAnchor(null),
      onFocus: show,
      onBlur: () => setAnchor(null),
    },
    tooltip: anchor
      ? createPortal(
          <aside role="tooltip" ref={tip} popover={topLayer ? "manual" : undefined} id={id} className="run-evidence-tooltip">
            {content}
          </aside>,
          document.body,
        )
      : null,
  };
}
