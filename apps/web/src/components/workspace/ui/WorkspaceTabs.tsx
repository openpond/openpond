import { useEffect, useRef, type ReactNode } from "react";
import { Pin, X } from "../../icons";
import { useRunEvidenceTooltip } from "../../training/useRunEvidenceTooltip";

type WorkspaceTab<Value extends string> = {
  value: Value;
  label: string;
  icon?: ReactNode;
  closable?: boolean;
  pinned?: boolean;
  title?: string;
};

export function WorkspaceTabs<Value extends string>({ label, value, tabs, onSelect, onClose, onTogglePin, idPrefix, className, trailing }: {
  label: string;
  value: Value;
  tabs: readonly WorkspaceTab<Value>[];
  onSelect: (value: Value) => void;
  onClose?: (value: Value) => void;
  onTogglePin?: (value: Value) => void;
  idPrefix?: string;
  className?: string;
  /** Controls that belong to the tab strip itself, such as the add button, shown after the last tab. */
  trailing?: ReactNode;
}) {
  const canPin = Boolean(onTogglePin);
  const selectedIndex = tabs.findIndex(tab => tab.value === value);
  const tabList = useRef<HTMLDivElement | null>(null);
  function close(tab: Value) {
    onClose?.(tab);
    requestAnimationFrame(() => tabList.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }));
  }
  useEffect(() => {
    const list = tabList.current;
    const selected = list?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    if (!list || !selected) return;
    const revealSelection = () => {
      const pinned = canPin ? null : list.querySelector<HTMLButtonElement>('[role="tab"][data-pinned]');
      if (pinned === selected) {
        list.scrollLeft = 0;
        return;
      }
      const { left, right } = (selected.closest(".workspace-tab-with-close") ?? selected).getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      const start = pinned?.getBoundingClientRect().right ?? bounds.left;
      if (left < start) list.scrollLeft += left - start;
      else if (right > bounds.right) list.scrollLeft += right - bounds.right;
    };
    revealSelection();
    const observer = new ResizeObserver(revealSelection);
    observer.observe(list);
    return () => observer.disconnect();
  }, [value, tabs.length, selectedIndex, canPin]);

  return <div ref={tabList} role="tablist" aria-label={label}
    className={["workspace-tabs", className].filter(Boolean).join(" ")}
    onKeyDown={event => {
      if (!tabs.length) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const focused = buttons.indexOf(event.target as HTMLButtonElement);
      const current = focused >= 0 ? focused : tabs.findIndex(tab => tab.value === value);
      if (event.key === "Delete" && tabs[current]?.closable && onClose) {
        event.preventDefault();
        close(tabs[current].value);
        return;
      }
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
        : event.key === "ArrowLeft" ? (current + tabs.length - 1) % tabs.length
        : event.key === "ArrowRight" ? (current + 1) % tabs.length : -1;
      if (next < 0) return;
      event.preventDefault();
      const tab = tabs[next];
      if (!tab) return;
      onSelect(tab.value);
      buttons[next]?.focus({ preventScroll: true });
    }}>
    {tabs.map(tab => {
      const closable = Boolean(tab.closable && onClose);
      const active = tab.value === value;
      const button = <WorkspaceTabButton key={tab.value} tab={tab} active={active} idPrefix={idPrefix}
        closable={closable} onSelect={() => onSelect(tab.value)} />;
      const pinnable = onTogglePin && tab.value !== "";
      const pinLabel = tab.pinned ? "Unpin" : "Pin";
      return closable || pinnable ? <div className="workspace-tab-with-close" role="presentation" key={tab.value}>
        {button}
        {pinnable && <button type="button" className="workspace-tab-pin" tabIndex={active ? 0 : -1}
          aria-label={`${pinLabel} ${tab.label}`} title={`${pinLabel} tab`} aria-pressed={Boolean(tab.pinned)}
          onClick={() => onTogglePin(tab.value)}>
          <Pin size={13} fill={tab.pinned ? "currentColor" : "none"} aria-hidden />
        </button>}
        {closable && <button type="button" className="workspace-tab-close" tabIndex={-1}
          aria-label={`Close ${tab.label}`} title="Close tab" onClick={() => close(tab.value)}>
          <X size={13} aria-hidden="true" />
        </button>}
      </div> : button;
    })}
    {trailing ? <div className="workspace-tabs-trailing" role="presentation">{trailing}</div> : null}
  </div>;
}

function WorkspaceTabButton({ tab, active, closable, idPrefix, onSelect }: {
  tab: WorkspaceTab<string>; active: boolean; closable: boolean; idPrefix?: string; onSelect(): void;
}) {
  const compact = Boolean(tab.closable || tab.title);
  const tooltip = useRunEvidenceTooltip(tab.title ?? tab.label);
  return <>
    <button type="button" role="tab"
      id={idPrefix ? `${idPrefix}-${tab.value}` : undefined}
      aria-controls={idPrefix ? `${idPrefix}-${tab.value}-panel` : undefined}
      aria-keyshortcuts={closable ? "Delete" : undefined}
      aria-selected={active} tabIndex={active ? 0 : -1} data-pinned={tab.pinned || undefined}
      className={active ? "active" : undefined} onClick={onSelect} {...(compact ? tooltip.triggerProps : {})}>
      {tab.icon ? <span aria-hidden="true">{tab.icon}</span> : null}
      <span className={compact ? "catalog-text catalog-text-compact" : undefined}>{tab.label}</span>
    </button>
    {compact ? tooltip.tooltip : null}
  </>;
}
