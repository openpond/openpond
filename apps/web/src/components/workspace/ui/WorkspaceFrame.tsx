import { ArrowLeft, Check, ChevronRight, Square } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { MoreHorizontal, X } from "../../icons";
import "../../../styles/workspace/panels.css";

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
  hint?: string;
  action: () => void;
  disabled?: boolean;
  active?: boolean;
  shortcut?: { visible: boolean; toggle: () => void; label?: string; title?: string };
};

export function WorkspaceActionButton({ label, icon, action, disabled, active, description, busy }: Omit<ToolbarAction, "id"> & { busy?: boolean }) {
  return (
    <button type="button" className="workspace-action-button" title={description ?? label} aria-label={label}
      aria-busy={busy || undefined} aria-pressed={active} disabled={disabled} onClick={action}>
      {icon ? <span aria-hidden="true">{icon}</span> : label}
    </button>
  );
}

type ToolbarGroup = { id: string; label: string; actions: ToolbarAction[]; searchable?: boolean };

export function WorkspaceCommandMenu({ label, actions = [], groups, icon, showLabel = false, triggerClassName, searchable = false, triggerRef, onTriggerFocus }: {
  label: string;
  actions?: ToolbarAction[];
  groups?: ToolbarGroup[];
  icon?: ReactNode;
  showLabel?: boolean;
  triggerClassName?: string;
  searchable?: boolean;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  onTriggerFocus?: (previous: EventTarget | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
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
      if (event.newState !== "open") {
        setQuery("");
        setGroupId(null);
        previousGroup.current = null;
      }
    };
    menu.addEventListener("toggle", focusMenu);
    return () => menu.removeEventListener("toggle", focusMenu);
  }, []);

  return (
    <div className="workspace-command-anchor">
      <button type="button" ref={trigger} className={["workspace-action-button", "workspace-command-trigger", triggerClassName].filter(Boolean).join(" ")}
        title={label} aria-label={label} aria-haspopup="menu" aria-expanded={expanded}
        onPointerDown={onTriggerFocus ? () => onTriggerFocus(document.activeElement) : undefined}
        onFocus={onTriggerFocus ? event => onTriggerFocus(event.relatedTarget) : undefined}
        onClick={() => {
          const menu = popover.current;
          if (!menu) return;
          menu.togglePopover();
          setExpanded(menu.matches(":popover-open"));
        }}>
        {icon ? <span aria-hidden="true">{icon}</span> : null}
        {showLabel ? label : null}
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
        {visibleActions.map(({ id, label: itemLabel, icon: itemIcon, description, hint, action, disabled, active, shortcut }) => (
          <div key={id} className="workspace-command-row" role="presentation">
          <button role={active === undefined ? "menuitem" : "menuitemcheckbox"} type="button"
            aria-checked={active} aria-description={hint} title={hint} disabled={disabled} onClick={() => {
              popover.current?.hidePopover();
              trigger.current?.focus({ preventScroll: true });
              action();
            }}>
            {itemIcon ? <span aria-hidden="true">{itemIcon}</span> : null}
            <span>{itemLabel}{description ? <small>{description}</small> : null}</span>
          </button>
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
