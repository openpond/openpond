import { useLayoutEffect, useRef, useState } from "react";
import { Info } from "lucide-react";

import {
  BookOpenText,
  CreditCard,
  FileText,
  Github,
  Globe2,
  HelpCircle,
  ChevronRight,
  MessageSquare,
  type LucideIcon,
} from "../icons";

type SidebarHelpItem = {
  icon: LucideIcon;
  label: string;
  url: string;
};

export const SIDEBAR_HELP_ITEMS = [
  {
    icon: BookOpenText,
    label: "Docs",
    url: "https://openpond.ai/docs",
  },
  {
    icon: FileText,
    label: "Blog",
    url: "https://openpond.ai/blog",
  },
  {
    icon: CreditCard,
    label: "Pricing",
    url: "https://openpond.ai/pricing",
  },
  {
    icon: Globe2,
    label: "Web app",
    url: "https://openpond.ai/sandboxes",
  },
  {
    icon: Github,
    label: "GitHub",
    url: "https://github.com/openpond/openpond",
  },
  {
    icon: MessageSquare,
    label: "Submit issue",
    url: "https://github.com/openpond/openpond/issues/new/choose",
  },
] as const satisfies readonly SidebarHelpItem[];

export function AccountHelpSubmenu({ onCloseAccount, onOpenAbout }: { onCloseAccount: () => void; onOpenAbout?: () => void }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open) submenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  function openAndFocus() {
    setOpen(true);
  }

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return <div className="user-auth-help" onKeyDown={(event) => {
    if (open && (event.key === "Escape" || event.key === "ArrowLeft")) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <button ref={triggerRef} type="button" className="user-auth-menu-link" role="menuitem"
      aria-haspopup="menu" aria-expanded={open}
      onClick={() => open ? close() : openAndFocus()}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") { event.preventDefault(); openAndFocus(); }
      }}>
      <HelpCircle size={15} /><span>Help</span><ChevronRight className="user-auth-help-chevron" size={14} />
    </button>
    {open ? <div ref={submenuRef} className="user-auth-help-submenu" role="menu" aria-label="Help"
      onKeyDown={(event) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(submenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        const current = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}>
      {onOpenAbout && <button type="button" className="user-auth-menu-link" role="menuitem" onClick={() => {
        onCloseAccount();
        onOpenAbout();
      }}><Info size={15} /><span>About OpenPond</span></button>}
      {SIDEBAR_HELP_ITEMS.map((item) => {
        const Icon = item.icon;
        return <a key={item.label} className="user-auth-menu-link" role="menuitem" href={item.url}
            target="_blank" rel="noreferrer" onClick={(event) => {
              event.preventDefault(); onCloseAccount(); void openExternalUrl(item.url);
            }}><Icon size={15} /><span>{item.label}</span></a>;
      })}
    </div> : null}
  </div>;
}

async function openExternalUrl(url: string): Promise<void> {
  const browser = window.openpond?.browser;
  if (browser?.openExternal) {
    const result = await browser.openExternal({
      conversationId: "openpond-help",
      url,
    });
    if (result.ok) return;
  }

  window.open(url, "_blank", "noopener,noreferrer");
}
