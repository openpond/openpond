import { useEffect, useRef, useState } from "react";
import { useRunEvidenceTooltip } from "../training/useRunEvidenceTooltip";

const TITLE_CHARACTER_INTERVAL_MS = 24;

export function SidebarAnimatedTitle({ title }: { title: string }) {
  const previousTitleRef = useRef(title);
  const [visibleTitle, setVisibleTitle] = useState(title);
  const tooltip = useRunEvidenceTooltip(title || "New task");

  useEffect(() => {
    const previousTitle = previousTitleRef.current;
    previousTitleRef.current = title;

    if (!title) {
      setVisibleTitle("");
      return;
    }
    if (previousTitle || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVisibleTitle(title);
      return;
    }

    const characters = Array.from(title);
    let visibleCharacterCount = 0;
    setVisibleTitle("");
    const timer = window.setInterval(() => {
      visibleCharacterCount += 1;
      setVisibleTitle(characters.slice(0, visibleCharacterCount).join(""));
      if (visibleCharacterCount >= characters.length) window.clearInterval(timer);
    }, TITLE_CHARACTER_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [title]);

  return (
    <span
      className="catalog-text catalog-text-compact"
      aria-label={title || "New task"}
      tabIndex={0}
      {...tooltip.triggerProps}
    >
      {visibleTitle || "New task"}
      {tooltip.tooltip}
    </span>
  );
}
