import { useState, type ComponentPropsWithoutRef } from "react";
import { useAppToast } from "../../../app/AppToastContext";
import { copyToClipboard } from "../../../lib/clipboard";
import { Check, Copy, WrapText } from "../../icons";
import { WorkspaceActionButton, WorkspaceHeader } from "./WorkspaceFrame";

export function WorkspaceViewer({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={["workspace-viewer", className].filter(Boolean).join(" ")} />;
}

export function WorkspaceCodeViewer({ title, source, fillCard }: { title: string; source: string; fillCard?: boolean }) {
  const [wrap, setWrap] = useState(false);
  const [copiedSource, setCopiedSource] = useState<string | null>(null);
  const toast = useAppToast();

  async function copy() {
    try {
      if (!await copyToClipboard(source)) throw new Error("Clipboard unavailable");
      setCopiedSource(source);
    } catch {
      toast?.("Could not copy source", "error");
    }
  }

  return <WorkspaceViewer className="workspace-code-viewer" role="region" aria-label={title} data-fill-card={fillCard || undefined}>
    <WorkspaceHeader title={title}>
      <WorkspaceActionButton label="Wrap lines" icon={<WrapText />} active={wrap} action={() => setWrap(current => !current)} />
      <WorkspaceActionButton label={copiedSource === source ? "Source copied" : "Copy source"}
        icon={copiedSource === source ? <Check /> : <Copy />} action={() => void copy()} />
    </WorkspaceHeader>
    <pre className={wrap ? "wrap" : undefined} tabIndex={0}><code>{source}</code></pre>
  </WorkspaceViewer>;
}
