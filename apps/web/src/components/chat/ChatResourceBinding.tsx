import { useEffect, useRef, useState } from "react";
import type { ChatContextSelectionState } from "../../hooks/useChatContextSelection";
import { Boxes } from "../icons";
import { ChatContextPicker, selectedResourceContextType, type ResourceContextType } from "./ChatContextPicker";

export function ChatResourceBinding({ context, chatName, preview, disabled }: {
  context: ChatContextSelectionState;
  chatName: string;
  preview?: { type: ResourceContextType; label: string };
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ResourceContextType>("model");
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const actualLabel = context.selection?.label ?? preview?.label;
  const boundType = selectedResourceContextType(context.selection) ?? preview?.type ?? "model";
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    const pointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", pointerDown);
    return () => document.removeEventListener("pointerdown", pointerDown);
  }, [open]);

  return (
    <div ref={root} className="composer-project-target open-up" onKeyDown={event => {
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        close();
      }
    }}>
      <button
        ref={trigger}
        type="button"
        className={actualLabel ? "composer-project-trigger" : "composer-icon"}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={actualLabel ? `${context.selection ? "Chat resource" : "Resource setup"}: ${actualLabel}` : "Use a model or benchmark in this chat"}
        title={actualLabel ? `${context.selection ? "Bound to this chat" : "Setup draft"}: ${actualLabel}` : "Use a model or benchmark in this chat"}
        onClick={() => {
          if (!open) {
            setType(boundType);
            setQuery("");
            void context.refreshLocalCatalog().catch(() => undefined);
          }
          setOpen(!open);
        }}
      >
        <Boxes size={14} aria-hidden="true" />
        {actualLabel ? <span>{actualLabel}</span> : null}
      </button>
      {open ? (
        <div role="dialog" aria-label={`Use a resource in ${chatName}`} className="composer-project-menu">
          <div className="composer-menu-search">
            <strong>Use a resource in {chatName}</strong>
          </div>
          <div className="composer-context-types" role="group" aria-label="Resource type">
            {(["model", "experiment"] as const).map(kind => (
              <button key={kind} type="button" aria-pressed={type === kind} onClick={() => {
                setType(kind);
                setQuery("");
              }}>
                {kind === "model" ? "Models" : "Benchmarks"}
              </button>
            ))}
          </div>
          <div className="composer-menu-search">
            <input aria-label="Search resources" placeholder="Search resources" autoFocus value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          <ChatContextPicker key={type} context={context} type={type} query={query} disabled={disabled} onClose={close} />
          {context.selection?.target.kind === "dataset" ? (
            <button className="composer-project-option" type="button" disabled={disabled || context.selecting}
              onClick={() => void context.select(null).then(cleared => { if (cleared) close(); }).catch(() => undefined)}>
              Clear attached dataset
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
