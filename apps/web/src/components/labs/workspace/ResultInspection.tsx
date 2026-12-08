import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import "../../../styles/labs/result-inspection.css";

export function inspectKey(
  event: KeyboardEvent<HTMLTableRowElement>,
  select: () => void,
  open: () => void,
) {
  if (event.target !== event.currentTarget) return;
  const row = event.currentTarget;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const next = event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
    if (next instanceof HTMLTableRowElement && next.hasAttribute("tabindex")) {
      next.focus();
      next.click();
    }
  } else if (event.key === "Enter") open();
  else if (event.key === " ") select();
  else return;
  event.preventDefault();
}

export function EvidenceValue({ value, empty = "Unavailable" }: { value: unknown; empty?: string }) {
  if (value == null) return <p>{empty}</p>;
  return <pre>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>;
}

export function Inspection({ list, title, children, close, open, openLabel = "Full detail", tabs }: {
  list: ReactNode;
  title?: string;
  children?: ReactNode;
  close: () => void;
  open?: () => void;
  openLabel?: string;
  tabs?: { historyId: string; selectedId: string | null; canShowHistoryBeside: boolean };
}) {
  const panel = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState({ compact: false, wide: false });
  const [beside, setBeside] = useState(false);
  const [detailHeight, setDetailHeight] = useState(185);
  const [listWidth, setListWidth] = useState(50);
  const detailId = useId();
  const inspecting = Boolean(title);
  const horizontal = beside && size.wide && !size.compact && (!tabs || tabs.canShowHistoryBeside);
  const hideList = inspecting && (tabs ? !horizontal : size.compact);

  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    const dock = node.closest(".workspace-dock-host");
    const observer = new ResizeObserver(() => {
      const width = node.clientWidth;
      const next = { compact: width <= 480 || Boolean(dock && dock.clientHeight <= 380), wide: width >= 760 };
      setSize(value => value.compact === next.compact && value.wide === next.wide ? value : next);
    });
    observer.observe(node);
    if (dock) observer.observe(dock);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (inspecting && size.compact && !tabs) detail.current?.focus({ preventScroll: true });
  }, [inspecting, size.compact, tabs]);

  function closeDetail() {
    const selected = listRef.current?.querySelector<HTMLElement>("tbody tr[aria-selected=true]");
    close();
    if (tabs) return;
    requestAnimationFrame(() => {
      const target = opener.current?.isConnected ? opener.current : selected;
      (target?.isConnected ? target : listRef.current?.querySelector<HTMLElement>("tbody tr[tabindex]"))?.focus();
    });
  }
  function resize(amount: number) {
    if (horizontal) setListWidth(value => Math.min(72, Math.max(28, value + amount)));
    else setDetailHeight(value => Math.min(640, Math.max(120, value + amount)));
  }
  return <div ref={panel} className="result-inspection" data-tabs={Boolean(tabs) || undefined}
    data-view={size.compact ? "compact" : horizontal ? "beside" : "below"}
    data-inspecting={inspecting} style={{ "--result-detail-height": `${detailHeight}px`, "--result-list-width": `${listWidth}%` } as CSSProperties}>
    <div ref={listRef} className="inspection-list" hidden={hideList}
      id={tabs && `${tabs.historyId}-panel`} role={tabs ? "tabpanel" : undefined} aria-labelledby={tabs?.historyId}
      onClickCapture={event => {
        if (event.target instanceof Element) opener.current = event.target.closest<HTMLElement>("tr[tabindex]");
      }}>
      {list}
    </div>
    {inspecting && <>
      {!size.compact && (!tabs || horizontal) && <div className="result-inspection-divider" role="separator" tabIndex={0}
        aria-label="Resize evidence inspector" aria-controls={tabs?.selectedId ? `${tabs.selectedId}-panel` : detailId} aria-orientation={horizontal ? "vertical" : "horizontal"}
        aria-valuemin={horizontal ? 28 : 120} aria-valuemax={horizontal ? 72 : 640} aria-valuenow={horizontal ? listWidth : detailHeight}
        aria-valuetext={horizontal ? `List width ${listWidth}%` : `Evidence height ${detailHeight} pixels`}
        onKeyDown={event => {
          if (horizontal ? !["ArrowLeft", "ArrowRight"].includes(event.key) : !["ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          resize((horizontal ? 4 : 24) * (event.key === (horizontal ? "ArrowRight" : "ArrowDown") ? 1 : -1));
        }}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          if (horizontal && panel.current?.clientWidth) resize(event.movementX * 100 / panel.current.clientWidth);
          else resize(event.movementY);
        }}
      />}
      <section key={tabs?.selectedId} ref={detail} id={tabs?.selectedId ? `${tabs.selectedId}-panel` : detailId}
        className="inspection-detail" role={tabs ? "tabpanel" : undefined} aria-labelledby={tabs?.selectedId ?? undefined}
        aria-label={tabs ? undefined : "Selected evidence"} tabIndex={tabs ? 0 : -1}
        onKeyDown={event => {
          if (event.defaultPrevented) return;
          if (event.key === "Escape") {
            event.preventDefault();
            closeDetail();
          } else if (!tabs && size.compact && event.target === event.currentTarget && ["ArrowDown", "ArrowUp"].includes(event.key)) {
            const row = listRef.current?.querySelector("tr[aria-selected=true]");
            const next = event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
            if (next instanceof HTMLTableRowElement && next.hasAttribute("tabindex")) {
              event.preventDefault();
              next.click();
            }
          }
        }}>
        <div className="inspection-actions result-inspection-header">
          <strong>{title}</strong>
          {!size.compact && size.wide && (!tabs || tabs.canShowHistoryBeside) && <button type="button" aria-pressed={beside} onClick={() => setBeside(value => !value)}>Beside</button>}
          {open && <button type="button" onClick={open}>{openLabel}</button>}
          {!tabs && <button type="button" onClick={closeDetail}>Back to list</button>}
        </div>
        {children}
      </section>
    </>}
  </div>;
}
