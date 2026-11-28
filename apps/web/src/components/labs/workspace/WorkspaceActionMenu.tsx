import { useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";

export type WorkspaceMenuAction = {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
  onSelect: () => void;
};

/** Secondary page actions share the dropdown menu surface instead of a row of buttons. */
export function WorkspaceActionMenu({
  label,
  actions,
  floating = false,
  triggerClassName = "training-icon-button",
}: {
  label: string;
  actions: WorkspaceMenuAction[];
  floating?: boolean;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open || floating) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open, floating]);
  if (!actions.length) return null;
  return (
    <div className="dropdown-select evaluation-action-menu" ref={root}>
      <button
        type="button"
        className={triggerClassName}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        popoverTarget={floating ? id : undefined}
        onClick={floating ? undefined : () => setOpen((value) => !value)}
      >
        <MoreHorizontal size={16} />
      </button>
      {open || floating ? (
        <div id={id} ref={menu} className="dropdown-menu" role="menu" aria-label={label}
          popover={floating ? "auto" : undefined}
          onToggle={floating ? event => setOpen(event.newState === "open") : undefined}>
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={() => {
                if (floating) menu.current?.hidePopover();
                else setOpen(false);
                action.onSelect();
              }}
            >
              <span>
                <span>{action.label}</span>
              </span>
              {action.description ? <small>{action.description}</small> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
