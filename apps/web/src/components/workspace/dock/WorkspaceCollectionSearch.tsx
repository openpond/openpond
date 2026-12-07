import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search } from "../../icons";
import { WorkspaceDockHeaderContext } from "./workspace-dock-context";

export function WorkspaceCollectionSearch({ label, value, onChange, modelSearch = false }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  modelSearch?: boolean;
}) {
  const header = useContext(WorkspaceDockHeaderContext);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  const active = Boolean(value.trim());

  useLayoutEffect(() => {
    if (expanded) input.current?.focus({ preventScroll: true });
  }, [expanded]);

  const field = <input ref={input} type="search" aria-label={label} placeholder={label} value={value}
    onChange={event => onChange(event.target.value)}
    onKeyDown={event => {
      if (!header || event.key !== "Escape" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      trigger.current?.focus({ preventScroll: true });
    }} />;
  if (!header) return modelSearch ? <label className="labs-search">
    <Search size={14} aria-hidden="true" />{field}
  </label> : field;

  return <>
    {createPortal(<button type="button" ref={trigger}
      className="workspace-collection-search-toggle"
      aria-label={label} title={label} aria-expanded={expanded} aria-controls={id}
      aria-description={active ? "A search filter is active." : undefined}
      data-search-active={active || undefined} onClick={() => setExpanded(open => !open)}>
      <Search size={14} aria-hidden="true" />
    </button>, header)}
    <div id={id} hidden={!expanded} className="workspace-collection-search">{field}</div>
  </>;
}
