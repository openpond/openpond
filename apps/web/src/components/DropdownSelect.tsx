import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, Plus } from "./startup-icons";
import type { DropdownOption } from "../lib/app-models";
import { useRunEvidenceTooltip } from "./training/useRunEvidenceTooltip";

export function DropdownSelect({
  value,
  options,
  disabled,
  compact,
  compactText = false,
  className,
  icon,
  triggerContent,
  placement = "bottom",
  label,
  description,
  tooltip,
  optionTooltips = true,
  searchable = false,
  searchPlaceholder,
  floating = false,
  topLayer = false,
  floatingMenuWidth,
  floatingMenuMaxHeight = 320,
  openOnHover = false,
  onOpenChange,
  dialogAutoFocus = false,
  onChange,
}: {
  value: string;
  options: DropdownOption[];
  disabled?: boolean;
  compact?: boolean;
  compactText?: boolean;
  className?: string;
  icon?: ReactNode;
  triggerContent?: ReactNode;
  placement?: "bottom" | "top" | "right";
  label: string;
  description?: string;
  tooltip?: string;
  optionTooltips?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  floating?: boolean;
  topLayer?: boolean;
  floatingMenuWidth?: number;
  floatingMenuMaxHeight?: number;
  openOnHover?: boolean;
  onOpenChange?: (open: boolean) => void;
  dialogAutoFocus?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerTooltip = useRunEvidenceTooltip(tooltip);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const hoverPreview = useRef(false);
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { onOpenChange?.(open); }, [onOpenChange, open]);
  function cancelHoverClose() {
    if (hoverCloseTimer.current !== null) clearTimeout(hoverCloseTimer.current);
    hoverCloseTimer.current = null;
  }
  function closeMenu() {
    cancelHoverClose();
    hoverPreview.current = false;
    setOpen(false);
  }
  function focusRightMenu() {
    const menu = menuRef.current?.querySelector('[role="menu"]');
    (menu?.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)')
      ?? menu?.querySelector<HTMLElement>('[role="menuitemradio"]:not(:disabled)'))?.focus();
  }
  useEffect(() => () => {
    if (hoverCloseTimer.current !== null) clearTimeout(hoverCloseTimer.current);
  }, []);
  useLayoutEffect(() => {
    if (!open || !topLayer) return;
    const menu = menuRef.current?.querySelector<HTMLElement>('[role="menu"]');
    if (!menu) return;
    menu.showPopover();
    menu.querySelector<HTMLInputElement>("input")?.focus();
    return () => { if (menu.matches(":popover-open")) menu.hidePopover(); };
  }, [open, topLayer]);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>();
  useLayoutEffect(() => {
    if (!open || (!floating && placement !== "right")) return;
    function position() {
      const rect = menuRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (placement === "right") {
        const width = Math.min(floatingMenuWidth ?? 240, window.innerWidth - 24);
        const maxHeight = Math.min(floatingMenuMaxHeight, window.innerHeight - 24);
        const height = Math.min(menuRef.current?.querySelector('[role="menu"]')?.getBoundingClientRect().height ?? maxHeight, maxHeight);
        const left = rect.right + 12 + width <= window.innerWidth - 12
          ? rect.right + 12 : Math.max(12, rect.left - width - 12);
        setMenuStyle({ position: "fixed", left, top: Math.max(12, Math.min(rect.top, window.innerHeight - height - 12)),
          width, minWidth: 0, maxWidth: "calc(100vw - 24px)", right: "auto", bottom: "auto", maxHeight, overflowY: "auto", zIndex: 1000 });
        return;
      }
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const upward = below < 180 && above > below;
      const width = Math.min(floatingMenuWidth ?? rect.width, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      // The requested width is a minimum: long labels widen the menu up to a cap instead of being clipped.
      const cap = floatingMenuWidth === undefined ? width : Math.min(Math.max(width, 340), window.innerWidth - 24);
      // Near the right edge the menu grows leftwards from the trigger's right edge.
      const alignRight = cap > width && rect.left + cap > window.innerWidth - 12 && rect.right - cap >= 12;
      const maxWidth = alignRight ? cap : Math.max(width, Math.min(cap, window.innerWidth - left - 12));
      setMenuStyle({ position: "fixed", ...(alignRight ? { left: "auto", right: Math.max(12, window.innerWidth - rect.right) } : { left, right: "auto" }), width: "max-content", minWidth: width, maxWidth, top: upward ? "auto" : rect.bottom + 5, bottom: upward ? window.innerHeight - rect.top + 5 : "auto", maxHeight: Math.max(80, Math.min(floatingMenuMaxHeight, upward ? above - 5 : below - 5)), overflowY: "auto", zIndex: 1000 });
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => { window.removeEventListener("resize", position); window.removeEventListener("scroll", position, true); };
  }, [open, floating, floatingMenuWidth, floatingMenuMaxHeight, placement]);
  useLayoutEffect(() => {
    if (open && placement === "right" && !hoverPreview.current) focusRightMenu();
  }, [open, placement]);
  const selected = options.find((option) => option.value === value) ?? options[0];
  const normalizedQuery = query.trim().toLowerCase();
  const visibleOptions = normalizedQuery
    ? options.filter((option) =>
        [option.label, option.shortLabel, option.description]
          .some((candidate) => candidate?.toLowerCase().includes(normalizedQuery)))
    : options;

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) closeMenu();
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        const hadFocus = menuRef.current?.contains(document.activeElement);
        closeMenu();
        if (hadFocus) triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div
      className={`dropdown-select ${className ?? ""} ${compact ? "compact" : ""} ${placement === "top" ? "open-up" : ""}`}
      onKeyDown={(event) => {
        if (open && (event.key === "Escape" || placement === "right" && event.key === "ArrowLeft")) {
          event.preventDefault(); event.stopPropagation(); closeMenu(); triggerRef.current?.focus();
        } else if (open && placement === "right" && event.key === "ArrowRight" && event.target === triggerRef.current) {
          event.preventDefault();
          cancelHoverClose();
          hoverPreview.current = false;
          focusRightMenu();
        } else if (!open && (event.key === "ArrowDown" || placement === "right" && event.key === "ArrowRight")) {
          if (disabled) return;
          event.preventDefault(); setOpen(true);
        } else if (open && (event.key === "ArrowDown" || event.key === "ArrowUp" ||
          !(event.target instanceof HTMLInputElement) && (event.key === "Home" || event.key === "End"))) {
          event.preventDefault();
          const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(':is([role="menuitemradio"], [role="menuitem"]):not(:disabled)') ?? []);
          if (!items.length) return;
          const current = items.indexOf(document.activeElement as HTMLElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
            : current < 0 ? (event.key === "ArrowDown" ? 0 : items.length - 1)
              : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }
      }}
      ref={menuRef}
      onPointerEnter={openOnHover ? (event) => {
        if (disabled || event.pointerType === "touch") return;
        cancelHoverClose();
        if (!open) {
          hoverPreview.current = true;
          setOpen(true);
        }
      } : undefined}
      onPointerLeave={openOnHover ? () => {
        if (!hoverPreview.current) return;
        cancelHoverClose();
        hoverCloseTimer.current = setTimeout(() => {
          if (!menuRef.current?.contains(document.activeElement)) closeMenu();
        }, 180);
      } : undefined}
    >
      <button
        type="button"
        ref={triggerRef}
        className={`dropdown-trigger ${open ? "active" : ""}`}
        disabled={disabled}
        data-autofocus={dialogAutoFocus || undefined}
        aria-label={label}
        aria-description={description}
        aria-haspopup="menu"
        aria-expanded={open}
        {...(!open && tooltip ? triggerTooltip.triggerProps : {})}
        onClick={() => {
          triggerTooltip.hideTooltip();
          cancelHoverClose();
          if (hoverPreview.current) {
            hoverPreview.current = false;
            if (placement === "right") focusRightMenu();
          } else if (open) closeMenu();
          else setOpen(true);
        }}
      >
        {triggerContent ?? <>
          {icon}
          <span className={compactText ? "catalog-text catalog-text-compact" : undefined}
            title={compactText || tooltip ? undefined : selected?.label}>{selected?.shortLabel ?? selected?.label ?? value}</span>
          {placement === "right" ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </>}
      </button>
      {tooltip && !open ? triggerTooltip.tooltip : null}
      {open && (
        <div className="dropdown-menu" data-compact-text={compactText || undefined} role="menu" popover={topLayer ? "auto" : undefined}
          onToggle={topLayer ? event => { if (event.newState === "closed") closeMenu(); } : undefined} style={floating || placement === "right" ? menuStyle : undefined}>
          {searchable ? (
            <label className="dropdown-search" onClick={(event) => event.stopPropagation()}>
              <span className="sr-only">{searchPlaceholder ?? `Search ${label}`}</span>
              <input
                autoFocus
                placeholder={searchPlaceholder ?? `Search ${label.toLowerCase()}`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          ) : null}
          {visibleOptions.map((option) => <DropdownItem key={option.value} option={option} selected={option.value === value}
              compactText={compactText} optionTooltips={optionTooltips} topLayer={topLayer} onSelect={() => {
                if (option.disabled) return;
                onChange(option.value);
                setQuery("");
                closeMenu();
                triggerRef.current?.focus();
              }} />)}
          {!visibleOptions.length ? <div className="dropdown-empty">No matches</div> : null}
        </div>
      )}
    </div>
  );
}

function DropdownItem({ option, selected, compactText, optionTooltips, topLayer, onSelect }: {
  option: DropdownOption; selected: boolean; compactText: boolean; optionTooltips: boolean; topLayer: boolean; onSelect(): void;
}) {
  const showRichTooltip = compactText && optionTooltips;
  const tooltip = useRunEvidenceTooltip(showRichTooltip ? <>{option.label}{option.description &&
    <small className="compact-tooltip-detail">{option.description}</small>}</> : undefined, topLayer);
  const paths = option.description?.split("\n") ?? [];
  return <>
    <button type="button" role={option.action ? "menuitem" : "menuitemradio"}
      aria-checked={option.action ? undefined : selected} aria-label={compactText ? option.label : undefined}
      aria-description={compactText ? option.description : undefined}
      title={!compactText && optionTooltips ? option.label : undefined} disabled={option.disabled}
      className={[selected ? "selected" : "", option.separatorBefore ? "separator-before" : "",
        option.icon || option.leadingIcon ? "with-icon" : ""].filter(Boolean).join(" ")}
      onClick={onSelect} {...(showRichTooltip ? tooltip.triggerProps : {})}>
      <span>
        {option.icon === "plus" ? <Plus size={13} /> : null}
        {option.leadingIcon ? <span className="dropdown-option-icon">{option.leadingIcon}</span> : null}
        <span className={compactText ? "dropdown-option-label catalog-text catalog-text-compact" : "dropdown-option-label"}>{option.label}</span>
        {option.trailingIcon || compactText ? <span className="dropdown-option-end">{option.trailingIcon}</span> : null}
      </span>
      {option.description && (compactText ? <small className="dropdown-compact-detail">
        <span className="catalog-text">{paths[0]}</span>
        {paths.length > 1 && <span>+{paths.length - 1}</span>}
      </small> : <small>{option.description}</small>)}
    </button>
    {showRichTooltip ? tooltip.tooltip : null}
  </>;
}
