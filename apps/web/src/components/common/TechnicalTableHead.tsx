import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";
import "../../styles/common/technical-table.css";

const minimum = 72;

function reset(table: HTMLTableElement) {
  table.style.removeProperty("--manual-table-width");
  for (const cell of Array.from(table.tHead?.rows[0]?.cells ?? [])) {
    cell.style.removeProperty("--manual-column-width");
  }
  table.removeAttribute("data-manual-columns");
}

// Freeze measured widths only once a user resizes. Authored colgroups (including
// spanning grader columns) resume control when the user resets the table.
function measure(cell: HTMLTableCellElement) {
  const table = cell.closest("table")!;
  const cells = Array.from(table.tHead!.rows[0].cells);
  const widths = cells.map(item => item.getBoundingClientRect().width);
  const index = cell.cellIndex;
  const original = widths[index];
  const total = widths.reduce((a, b) => a + b, 0);
  const manual = table.hasAttribute("data-manual-columns");
  let started = false;
  function move(delta: number) {
    if (!started) {
      cells.forEach((item, i) => item.style.setProperty("--manual-column-width", widths[i] + "px"));
      table.setAttribute("data-manual-columns", "");
      started = true;
    }
    const width = Math.max(minimum, original + delta);
    cell.style.setProperty("--manual-column-width", width + "px");
    table.style.setProperty("--manual-table-width", total + width - original + "px");
  }
  return { move, cancel: () => manual ? move(0) : reset(table) };
}

function Grip({ cell }: { cell: HTMLTableCellElement }) {
  const drag = useRef<({ x: number } & ReturnType<typeof measure>) | null>(null);
  const table = cell.closest("table")!;
  const cancel = () => {
    drag.current?.cancel();
    drag.current = null;
  };
  const name = cell.getAttribute("aria-label") || cell.textContent?.trim() || String(cell.cellIndex + 1);
  return <button type="button" className="technical-column-grip"
    aria-label={`Resize ${name} column`}
    title="Drag or use arrow keys to resize. Double-click or press Home to reset all columns."
    onClick={event => { event.stopPropagation(); if (event.detail === 0) reset(table); }}
    onDoubleClick={event => { event.stopPropagation(); reset(table); }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, ...measure(cell) };
    }}
    onPointerMove={event => {
      if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
        drag.current.move(event.clientX - drag.current.x);
      }
    }}
    onPointerUp={() => { drag.current = null; }}
    onLostPointerCapture={cancel}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Home") reset(table);
      else if (event.key === "Escape") cancel();
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        measure(cell).move((event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 32 : 8));
      } else return;
      event.preventDefault();
    }}
  />;
}

// React owns the header label and can replace its text node on update.
// Give the resize control an empty portal target that survives those updates.
function ColumnGrip({ cell }: { cell: HTMLTableCellElement }) {
  const [slot] = useState(() => document.createElement("span"));
  useLayoutEffect(() => {
    if (slot.parentNode !== cell) cell.append(slot);
  });
  useLayoutEffect(() => () => slot.remove(), [slot]);
  return createPortal(<Grip cell={cell} />, slot);
}

export function TechnicalTableHead(props: ComponentPropsWithoutRef<"thead">) {
  const head = useRef<HTMLTableSectionElement>(null);
  const [cells, setCells] = useState<HTMLTableCellElement[]>([]);
  // Resolve actual leaf cells so mapped headers, fragments and sort controls
  // keep their original markup and event owners.
  useLayoutEffect(() => {
    const section = head.current!;
    const row = section.rows.length === 1 ? section.rows[0] : undefined;
    const next = Array.from(row?.cells ?? []);
    if (next.some(cell => cell.colSpan !== 1)) next.length = 0;
    if (next.length !== cells.length || next.some((cell, index) => cell !== cells[index])) {
      reset(section.closest("table")!);
      setCells(next);
    }
  });
  return <thead {...props} ref={head} data-technical-head="">
    {props.children}
    {cells.map((cell, index) => cell.hasAttribute("data-fixed-column") ? null : <ColumnGrip key={index} cell={cell} />)}
  </thead>;
}
