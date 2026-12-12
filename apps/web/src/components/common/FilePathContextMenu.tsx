import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useAppToast } from "../../app/AppToastContext";
import { copyToClipboard } from "../../lib/clipboard";
import { Copy, Unlink } from "lucide-react";

type FolderActions = { onUnlink?: () => void; removeLabel?: string };
type FilePathMenu = { path: string; title: string; x: number; y: number; trigger: HTMLElement; folder?: FolderActions };

export function useFilePathContextMenu() {
  const [menu, setMenu] = useState<FilePathMenu | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const open = useCallback((event: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>, path: string, title = path, folder?: FolderActions) => {
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ("clientX" in event && event.clientX) || bounds.left;
    const y = ("clientY" in event && event.clientY) || bounds.bottom;
    setMenu({
      path,
      title,
      trigger: event.currentTarget,
      folder,
      x: Math.max(8, Math.min(x, window.innerWidth - 172)),
      y: Math.max(8, Math.min(y, window.innerHeight - (folder?.onUnlink ? 82 : 50))),
    });
  }, []);
  return {
    openFilePathMenu: open,
    filePathMenu: <FilePathContextMenu menu={menu} onClose={close} />,
  };
}

function FilePathContextMenu({
  menu,
  onClose,
}: {
  menu: FilePathMenu | null;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const showToast = useAppToast();
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus();
    const close = () => onClose();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        menu.trigger.focus();
        close();
      } else if (event.key === "Tab") close();
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const buttons = Array.from(menuRef.current?.querySelectorAll("button") ?? []);
        if (buttons.length < 2) return;
        event.preventDefault();
        const current = buttons.findIndex(button => button === document.activeElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        buttons[(current + step + buttons.length) % buttons.length]?.focus();
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu, onClose]);

  if (!menu || typeof document === "undefined") return null;
  return createPortal(
    <div
      aria-label={`${menu.title} ${menu.folder ? "folder" : "file"} actions`}
      className="activity-artifact-context-menu"
      ref={menuRef}
      role="menu"
      style={{ left: menu.x, top: menu.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button
        role="menuitem"
        type="button"
        onClick={() => {
          void copyToClipboard(menu.path).then((copied) => {
            if (!copied) showToast?.("Could not copy this file path.", "error");
          });
          menu.trigger.focus();
          onClose();
        }}
      >
        <Copy aria-hidden size={14} />
        <span>Copy path</span>
      </button>
      {menu.folder?.onUnlink ? <button type="button" role="menuitem" onClick={() => {
        menu.trigger.focus();
        onClose();
        menu.folder?.onUnlink?.();
      }}><Unlink aria-hidden size={14} /><span>{menu.folder.removeLabel ?? "Unlink from project"}</span></button> : null}
    </div>,
    document.body,
  );
}
