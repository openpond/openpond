import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronRight, MoreHorizontal, Square, X } from "../../startup-icons";
import "../../../styles/workspace/panels.css";
import "../../../styles/workspace/inner-tabs.css";
import "../../../styles/workspace/panel-bars.css";
import "../../../styles/workspace/table-rows.css";

type FrameProps = ComponentPropsWithoutRef<"section"> & {
  as?: "main" | "section" | "aside" | "div";
  panel: string;
};

export function WorkspaceFrame({ as: Element = "section", panel, className, ...props }: FrameProps) {
  return <Element {...props} data-workspace-panel={panel} className={["workspace-frame", className].filter(Boolean).join(" ")} />;
}

export type ToolbarAction = {
  id: string;
  label: string;
  icon?: ReactNode;
  description?: string;
  descriptionLeading?: ReactNode;
  /** Actions with the same section are grouped under a small heading. */
  section?: string;
  hint?: string;
  action: () => void;
  disabled?: boolean;
  active?: boolean;
  shortcut?: { visible: boolean; toggle: () => void; label?: string; title?: string };
  trailingAction?: { label: string; icon: ReactNode; action: () => void; className?: string };
};

export function WorkspaceActionButton({ label, icon, action, disabled, active, description, busy }: Omit<ToolbarAction, "id"> & { busy?: boolean }) {
  return (
    <button type="button" className="workspace-action-button app-tooltip" data-tooltip={description ?? label} data-tooltip-placement="bottom" aria-label={label}
      aria-busy={busy || undefined} aria-pressed={active} disabled={disabled} onClick={action}>
      {icon ? <span aria-hidden="true">{icon}</span> : label}
    </button>
  );
}

type ToolbarGroup = { id: string; label: string; actions: ToolbarAction[]; searchable?: boolean };

export function WorkspaceCommandMenu({ label, actions = [], groups, icon, showLabel = false, displayLabel, triggerClassName,
  searchable = false, triggerRef, onTriggerFocus, onOpenChange, hoverCloseDelayMs }: {
  label: string;
  actions?: ToolbarAction[];
  groups?: ToolbarGroup[];
  icon?: ReactNode;
  showLabel?: boolean;
  displayLabel?: string;
  triggerClassName?: string;
  searchable?: boolean;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  onOpenChange?: (open: boolean) => void;
  onTriggerFocus?: (previous: EventTarget | null) => void;
  hoverCloseDelayMs?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleLabel = displayLabel ?? (showLabel ? label : undefined);
  const [query, setQuery] = useState("");
  const [groupId, setGroupId] = useState<string | null>(null);
  const currentGroup = groups?.find(group => group.id === groupId);
  const canSearch = currentGroup ? Boolean(currentGroup.searchable) : searchable;
  const currentActions = currentGroup?.actions ?? actions;
  const visibleActions = query.trim()
    ? currentActions.filter(action => action.label.toLowerCase().includes(query.trim().toLowerCase()))
    : currentActions;
  const localTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? localTrigger;
  const popover = useRef<HTMLDivElement>(null);
  const previousGroup = useRef<string | null>(null);
  const hoverOpened = useRef(false);
  const hoverClose = useRef<number | undefined>(undefined);

  function showGroup(id: string | null) {
    if (groupId) previousGroup.current = groupId;
    setGroupId(id);
    setQuery("");
  }

  // Closed toolbars can have dozens of commands. Mount them only while the
  // popover is open and measure again when entering a taller submenu.
  useLayoutEffect(() => {
    const menu = popover.current;
    if (!expanded || !menu || !trigger.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const width = Math.min(245, window.innerWidth - 16);
    const roomBelow = window.innerHeight - anchor.bottom - 12;
    const top = menu.scrollHeight > roomBelow && roomBelow < anchor.top
      ? Math.max(8, anchor.top - menu.scrollHeight - 4) : anchor.bottom + 4;
    menu.style.setProperty("--workspace-menu-left", Math.max(8, Math.min(anchor.left, window.innerWidth - 8 - width)) + "px");
    menu.style.setProperty("--workspace-menu-top", top + "px");
    if (hoverOpened.current) return;
    const previous = !groupId && previousGroup.current
      ? [...menu.querySelectorAll<HTMLButtonElement>("[data-command-group]")].find(item => item.dataset.commandGroup === previousGroup.current)
      : null;
    (previous ?? menu.querySelector<HTMLElement>(canSearch ? "input" : '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)'))?.focus();
  }, [expanded, groupId, canSearch, trigger]);
  useEffect(() => {
    const menu = popover.current;
    if (!menu) return;
    const focusMenu = (event: ToggleEvent) => {
      setExpanded(event.newState === "open");
      onOpenChange?.(event.newState === "open");
      if (event.newState !== "open") {
        hoverOpened.current = false;
        window.clearTimeout(hoverClose.current);
        setQuery("");
        setGroupId(null);
        previousGroup.current = null;
      }
    };
    menu.addEventListener("toggle", focusMenu);
    return () => {
      window.clearTimeout(hoverClose.current);
      menu.removeEventListener("toggle", focusMenu);
      onOpenChange?.(false);
    };
  }, [onOpenChange]);

  return (
    <div className="workspace-command-anchor"
      onPointerEnter={hoverCloseDelayMs === undefined ? undefined : event => {
        if (event.pointerType !== "mouse") return;
        window.clearTimeout(hoverClose.current);
        const menu = popover.current;
        if (!menu || menu.matches(":popover-open")) return;
        hoverOpened.current = true;
        menu.showPopover();
        setExpanded(true);
      }}
      onPointerLeave={hoverCloseDelayMs === undefined ? undefined : event => {
        if (event.pointerType !== "mouse" || !hoverOpened.current) return;
        hoverClose.current = window.setTimeout(() => {
          const menu = popover.current;
          if (hoverOpened.current && menu?.matches(":popover-open")) menu.hidePopover();
        }, hoverCloseDelayMs);
      }}>
      <button type="button" ref={trigger} className={["workspace-action-button", "workspace-command-trigger", "app-tooltip", triggerClassName].filter(Boolean).join(" ")}
        data-tooltip={label} data-tooltip-placement="bottom" aria-label={label} aria-haspopup="menu" aria-expanded={expanded}
        onPointerDown={onTriggerFocus ? () => onTriggerFocus(document.activeElement) : undefined}
        onFocus={onTriggerFocus ? event => onTriggerFocus(event.relatedTarget) : undefined}
        onClick={() => {
          const menu = popover.current;
          if (!menu) return;
          if (hoverOpened.current && menu.matches(":popover-open")) {
            hoverOpened.current = false;
            window.clearTimeout(hoverClose.current);
            menu.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
            return;
          }
          menu.togglePopover();
          setExpanded(menu.matches(":popover-open"));
        }}>
        {icon ? <span aria-hidden="true">{icon}</span> : null}
        {visibleLabel && <span className="workspace-command-trigger-label">{visibleLabel}</span>}
      </button>
      <div ref={popover} popover="auto" className="workspace-command-menu" role="menu" aria-label={currentGroup?.label ?? label}
        onKeyDown={(event) => {
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
          const focus = document.activeElement;
          const index = items.indexOf(focus as HTMLButtonElement);
          if (event.key === "Escape" || (event.key === "ArrowLeft" && currentGroup && !(focus instanceof HTMLInputElement))) {
            event.preventDefault();
            event.stopPropagation();
            if (currentGroup) showGroup(null);
            else {
              event.currentTarget.hidePopover();
              trigger.current?.focus();
            }
            return;
          }
          if (event.key === "ArrowRight" && focus instanceof HTMLButtonElement && focus.dataset.commandGroup) {
            event.preventDefault();
            showGroup(focus.dataset.commandGroup);
            return;
          }
          if (focus instanceof HTMLInputElement && ["Home", "End"].includes(event.key)) return;
          const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
            : event.key === "ArrowDown" ? (index + 1) % items.length
            : event.key === "ArrowUp" ? (index < 0 ? items.length - 1 : (index + items.length - 1) % items.length) : -1;
          if (next < 0 || !items.length) return;
          event.preventDefault();
          items[next]?.focus();
        }}>
        {expanded && <>
        {currentGroup && <button type="button" className="workspace-command-back" aria-label="Back to Main menu" onClick={() => showGroup(null)}>
          <ArrowLeft size={15} aria-hidden="true" />{currentGroup.label}
        </button>}
        {groups && !currentGroup && groups.map(group => <button type="button" data-command-group={group.id} key={group.id}
          role="menuitem" aria-haspopup="menu" onClick={() => showGroup(group.id)}>
          <span>{group.label}</span><ChevronRight className="workspace-command-chevron" size={14} aria-hidden="true" />
        </button>)}
        {canSearch ? <input type="search" aria-label={`Search ${(currentGroup?.label ?? label).toLowerCase()}`}
          value={query} placeholder="Search tools…" onChange={event => setQuery(event.target.value)} /> : null}
        {(!groups || currentGroup) && visibleActions.length === 0 ? <p role="status" className="workspace-command-empty">No tools match.</p> : null}
        {visibleActions.map(({ id, label: itemLabel, icon: itemIcon, description, descriptionLeading, hint, action, disabled, active, shortcut, trailingAction, section }, index) => (
          <div key={id} className="workspace-command-row" role="presentation" data-section={section}
            data-section-start={section && section !== visibleActions[index - 1]?.section ? "" : undefined}>
          <button role={active === undefined ? "menuitem" : "menuitemcheckbox"} type="button"
            aria-checked={active} aria-description={hint} title={hint} disabled={disabled} onClick={() => {
              popover.current?.hidePopover();
              trigger.current?.focus({ preventScroll: true });
              action();
            }}>
            {itemIcon ? <span aria-hidden="true">{itemIcon}</span> : null}
            <span className="workspace-command-copy"><span className="workspace-command-label">{itemLabel}</span>
              {description ? <small>{descriptionLeading}{description}</small> : null}</span>
          </button>
          {trailingAction && <button type="button" role="menuitem"
            className={["workspace-command-trailing", trailingAction.className].filter(Boolean).join(" ")}
            aria-label={trailingAction.label} title={trailingAction.label} onClick={() => {
              popover.current?.hidePopover();
              trigger.current?.focus({ preventScroll: true });
              trailingAction.action();
            }}>{trailingAction.icon}</button>}
          {shortcut && <button type="button" role="menuitemcheckbox" aria-checked={shortcut.visible}
            className="workspace-shortcut-toggle" aria-label={shortcut.label ?? `Show ${itemLabel} on sidebar`}
            title={shortcut.title ?? (shortcut.visible ? "Hide from sidebar" : "Show on sidebar")} onClick={shortcut.toggle}>
            {shortcut.visible ? <Check size={16} /> : <Square size={14} />}
          </button>}
          </div>
        ))}
        </>}
      </div>
    </div>
  );
}

export function WorkspaceHeader({ title, scope, children, actions, onHide, controlsLabel, className }: {
  title: string;
  scope?: string | null;
  children?: ReactNode;
  actions?: ToolbarAction[];
  onHide?: () => void;
  controlsLabel?: string;
  className?: string;
}) {
  return (
    <header className={["workspace-header", className].filter(Boolean).join(" ")}>
      <div className="workspace-header-title">
        <span title={title}>{title}</span>
        {scope ? <small title={scope}>{scope}</small> : null}
      </div>
      {children}
      {actions?.length ? <WorkspaceCommandMenu label={controlsLabel ?? `${title} actions`} icon={<MoreHorizontal size={16} />} actions={actions} /> : null}
      {onHide ? <WorkspaceActionButton label={`Hide ${title}`} icon={<X size={16} />} action={onHide} /> : null}
    </header>
  );
}
