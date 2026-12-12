import {
  BookOpenText,
  CreditCard,
  FileText,
  Github,
  Globe2,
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

export async function openExternalUrl(url: string): Promise<void> {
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
