import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { TeamChatAttachment, TeamChatMember } from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { apiFetch, ApiRequestError } from "../../api/api-client";
import { ConnectionRequestError } from "../../api/connection-status";
import { RegisterToastTarget, useAppToast, useErrorToast } from "../../app/AppToastContext";
import type { ShowAppToast } from "../../app/app-state";
import { DropdownSelect } from "../DropdownSelect";
import { ArrowRight, FileText, X } from "../icons";
import { WorkspaceDocumentPreview } from "../workspace-diff/WorkspaceDocumentPreview";
import "../../styles/team-chat/team-pdf.css";

type Scope = {
  connection: ClientConnection | null;
  teamId: string | null;
  teamName: string | null;
  actorId: string | null;
  sender: string;
  members: TeamChatMember[];
  openThread(id: string): void;
};
export const TeamPdfContext = createContext<Scope | null>(null);

export function useTeamMessageReceipt(
  teamId: string | null,
  actorId: string | null,
  openThread: (id: string) => Promise<void>,
  showToast: ShowAppToast,
) {
  useEffect(() => {
    function notify(event: Event) {
      const receipt = (event as CustomEvent).detail;
      if (!receipt?.sent || receipt.teamId !== teamId || receipt.actorId !== actorId) return;
      showToast("Sent to " + receipt.destination, "success", {
        dedupeKey: "team-message:" + receipt.messageId,
        actionLabel: "Open in Team Chat",
        onAction: async () => { await openThread(receipt.threadId); },
      });
    }
    window.addEventListener("openpond:team-message-sent", notify);
    return () => window.removeEventListener("openpond:team-message-sent", notify);
  }, [teamId, actorId, openThread, showToast]);
}

export function TeamSidePanel({
  children,
  title,
  close,
  drawer = false,
  locked = false,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  drawer?: boolean;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const register = useContext(RegisterToastTarget);
  useEffect(() => {
    const panel = ref.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  return createPortal(
    <dialog
      className={drawer ? "team-pdf-panel drawer" : "team-pdf-panel"}
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) close();
      }}
    >
      <header>
        <strong>{title}</strong>
        <button type="button" disabled={locked} aria-label="Close" onClick={close}>
          <X size={17} />
        </button>
      </header>
      {children}
      <div ref={register} className="app-toast-anchor" />
    </dialog>,
    document.body,
  );
}

function fileSize(bytes: number) {
  return bytes < 1024 * 1024
    ? Math.max(1, Math.round(bytes / 1024)) + " KB"
    : (bytes / 1048576).toFixed(1) + " MB";
}

export function SharePdfButton(props: {
  name: string;
  read: () => Promise<string>;
  className?: string;
}) {
  const scope = useContext(TeamPdfContext);
  const toast = useAppToast();
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<{ content: string; key: string; name: string } | null>(null);
  const key = JSON.stringify([scope?.actorId, scope?.teamId, scope?.connection?.serverUrl]);
  useEffect(() => {
    setDraft(null);
  }, [key]);
  if (!scope || !/\.pdf$/i.test(props.name)) return null;

  async function start() {
    if (!scope?.connection || !scope.actorId || !scope.teamId) {
      toast?.("Choose a shared workspace to send this PDF.", "error");
      return;
    }
    setLoading(true);
    try {
      const content = await props.read();
      if (!content.startsWith("JVBERi0") || content.length > 16 * 1024 * 1024)
        throw new Error("Choose a PDF up to 12 MiB.");
      setDraft({ content, key, name: props.name });
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Cannot open this PDF.", "error");
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <button
        className={props.className ?? "team-pdf-share"}
        type="button"
        title="Share PDF"
        aria-label={"Share " + props.name}
        disabled={loading}
        onClick={(event) => {
          event.stopPropagation();
          void start();
        }}
      >
        {loading ? "Opening…" : "Share"}
      </button>
      {draft && key === draft.key && (
        <Review
          scope={scope}
          name={draft.name}
          content={draft.content}
          close={() => setDraft(null)}
          read={props.read}
        />
      )}
    </>
  );
}

function Review({
  scope,
  name,
  content,
  close,
  read,
}: {
  scope: Scope;
  name: string;
  content: string;
  close: () => void;
  read: () => Promise<string>;
}) {
  const [recipient, select] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const toast = useAppToast();
  const [people, setPeople] = useState(scope.members);
  useEffect(() => {
    if (!scope.connection || !scope.teamId) return;
    const controller = new AbortController();
    void api
      .teamChatMembers(scope.connection, scope.teamId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPeople(result.members);
      })
      .catch(() => {
        if (!controller.signal.aborted) toast?.("Could not refresh teammates.", "error");
      });
    return () => controller.abort();
  }, [scope.connection, scope.teamId, toast]);
  const options = people
    .filter((p) => !p.blocked && p.userId !== scope.actorId)
    .map((p) => ({
      value: p.userId,
      label:
        p.name +
        (p.handle
          ? " (@" + p.handle + ")"
          : people.filter((m) => m.name === p.name).length > 1
            ? " (" + p.userId.slice(-6) + ")"
            : ""),
    }));
  const chosen = options.find((o) => o.value === recipient);
  const submitting = useRef(false);
  async function submit() {
    if (!chosen || !scope.connection || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      if ((await read()) !== content)
        throw new Error("The PDF changed. Close this window and review the new file.");
      const receipt = await apiFetch<{ threadId: string }>(
        scope.connection,
        "/v1/team-chat/share-pdf",
        {
          method: "POST",
          body: JSON.stringify({
            actorId: scope.actorId,
            teamId: scope.teamId,
            recipientId: recipient,
            requestId,
            name,
            message,
            contentsBase64: content,
          }),
        },
      );
      close();
      toast?.("Sent to " + chosen.label, "success", {
        actionLabel: "Open DM",
        onAction: () => scope.openThread(receipt.threadId),
      });
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not send the PDF.", "error");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <TeamSidePanel title="Share PDF" locked={busy} close={close}>
      <p>
        {scope.sender} in {scope.teamName}
      </p>
      <div className="team-pdf-summary">
        <FileText size={24} />
        <span>
          <strong>{name}</strong>
          <small>PDF · {fileSize(atob(content).length)}</small>
        </span>
      </div>
      <DropdownSelect
        searchable
        topLayer
        floating
        label="Send a direct message to"
        value={recipient}
        triggerContent={chosen?.label ?? "Choose a teammate"}
        searchPlaceholder="Search teammates"
        disabled={busy}
        options={options}
        onChange={(value) => {
          select(value);
          setRequestId(crypto.randomUUID());
        }}
      />
      <textarea
        rows={3}
        maxLength={100000}
        aria-label="Optional message"
        placeholder="Add a message (optional)"
        value={message}
        disabled={busy}
        onChange={(e) => {
          setMessage(e.target.value);
          setRequestId(crypto.randomUUID());
        }}
      />
      <footer>
        <button type="button" onClick={close} disabled={busy}>
          Cancel
        </button>
        <button type="button" disabled={busy || !chosen} onClick={() => void submit()}>
          {busy ? "Sending…" : "Send PDF"}
        </button>
      </footer>
    </TeamSidePanel>
  );
}

export function teamPdfButtonId(attachmentId: string) {
  return "team-pdf-" + encodeURIComponent(attachmentId);
}

export function TeamPdfCard({
  attachment,
  connection,
  teamId,
  onReply,
}: {
  attachment: TeamChatAttachment;
  connection: ClientConnection | null;
  teamId: string;
  onReply?: () => void;
}) {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>();
  const opener = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useErrorToast(error && !(error instanceof ConnectionRequestError)
    ? "Could not open this PDF. Check your access and try again." : null);
  const unavailable = attachment.status === "failed" ||
    error instanceof ApiRequestError && [401, 403, 404, 410].includes(error.status);

  async function open() {
    if (!connection || request.current || attachment.status !== "ready") return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const { contentsBase64 } = await apiFetch<{ contentsBase64: string }>(
        connection,
        "/v1/team-chat/pdf/" +
          encodeURIComponent(attachment.id) +
          "?teamId=" +
          encodeURIComponent(teamId),
        { signal: controller.signal, cache: "no-store" },
      );
      if (!controller.signal.aborted) setContent(contentsBase64);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function close() {
    setContent(null);
    // Incoming messages can move the original card while the drawer is modal.
    requestAnimationFrame(() => {
      const card = opener.current;
      if (!card?.isConnected || !card.checkVisibility()) return;
      card.scrollIntoView({ block: "nearest" });
      card.focus({ preventScroll: true });
    });
  }

  const label = loading ? "Opening…" : unavailable ? "Unavailable" :
    attachment.status === "pending" ? "Sending…" : error ? "Retry" : "Open";
  return (
    <>
      <button
        ref={opener}
        id={teamPdfButtonId(attachment.id)}
        type="button"
        className="team-pdf-summary"
        disabled={loading || !connection || attachment.status !== "ready"}
        onClick={() => void open()}
        aria-label={(unavailable ? "Check access to " : "Open ") + attachment.name}
      >
        <FileText size={25} />
        <span>
          <strong>{attachment.name}</strong>
          <small>PDF / {fileSize(attachment.sizeBytes)} / {label}</small>
        </span>
        <ArrowRight size={16} />
      </button>
      {content && (
        <TeamSidePanel title="PDF preview" drawer close={close}>
          <TeamPdfContext.Provider value={null}>
            <WorkspaceDocumentPreview path={attachment.name} contentBase64={content} />
          </TeamPdfContext.Provider>
          {onReply && <footer>
            <button type="button" onClick={() => { setContent(null); onReply(); }}>Reply to message</button>
          </footer>}
        </TeamSidePanel>
      )}
    </>
  );
}
