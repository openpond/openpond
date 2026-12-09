import { useEffect, useRef, useState } from "react";
import { useCatalogVisible } from "./catalog-visibility";

export function useResultEvidenceVisible(available: boolean) {
  const visible = useCatalogVisible();
  const cell = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!cell.current || !visible || seen || !available) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(cell.current);
    return () => observer.disconnect();
  }, [available, seen, visible]);
  return { cell, enabled: available && visible && seen };
}
