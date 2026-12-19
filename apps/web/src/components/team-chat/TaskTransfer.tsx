import { useContext, useState } from "react";
import type { FileOutputRef, TeamTaskBoard, TeamTaskLink } from "@openpond/contracts";
import { apiFetch } from "../../api/api-client";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { useCachedWorkOutputs } from "../outputs/useCachedWorkOutputs";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope, type TaskActions } from "./TeamTasks";

type Receipt = { id: string; name: string; revision: number; sha256: string };
type Loaded = TaskActions & { board: TeamTaskBoard };

function receiptKey(file: FileOutputRef, board: TeamTaskBoard) {
  return JSON.stringify(["openpond:task-transfer", board.teamId, board.userId, file.sourceTaskId, file.id]);
}
function previous(file: FileOutputRef, board: TeamTaskBoard): Receipt | null {
  try {
    return JSON.parse(localStorage.getItem(receiptKey(file, board)) ?? "null");
  } catch {
    return null;
  }
}
export function LocalFilePicker({
  actions: a,
  onPin,
}: {
  actions: Loaded;
  onPin: (link: TeamTaskLink) => void;
}) {
  const { connection } = useContext(TaskScope)!;
  const { outputs, error } = useCachedWorkOutputs(
    connection,
    JSON.stringify([a.board.teamId, a.board.userId]),
    true,
  );
  const [choice, pick] = useState("");
  useErrorToast(error);
  const options = outputs
    .filter((f) => f.location.kind === "local" && a.sessions.some((s) => s.id === f.sourceTaskId))
    .map((f) => ({
      file: f,
      value: JSON.stringify([f.id, f.revision, f.sourceTaskId]),
      label: f.title,
      description: "Desktop / v" + f.revision,
    }));
  const file = options.find((o) => o.value === choice)?.file;
  return (
    <>
      <DropdownSelect
        label="Desktop files"
        floating
        topLayer
        searchable
        triggerContent={file ? undefined : "Choose a local revision"}
        value={choice}
        options={options}
        onChange={pick}
      />
      {file && <ConfirmTransfer key={choice} file={file} actions={a} onPin={onPin} />}
    </>
  );
}

export function ConfirmTransfer({
  file,
  actions: a,
  onPin,
}: {
  file: FileOutputRef;
  actions: Loaded;
  onPin: (link: TeamTaskLink) => void;
}) {
  const scope = useContext(TaskScope)!;
  const [busy, setBusy] = useState(false);
  const toast = useAppToast();
  const last = previous(file, a.board);
  async function transfer() {
    if (!scope.connection || busy || !a.current()) return;
    if (last?.sha256 === file.sha256) {
      onPin({ kind: "output", id: last.id, title: last.name, version: String(last.revision) });
      return;
    }
    setBusy(true);
    try {
      const receipt = await apiFetch<Receipt>(scope.connection, "/v1/team-chat/tasks/transfer", {
        method: "POST",
        body: JSON.stringify({
          actorId: a.board.userId,
          teamId: a.board.teamId,
          sessionId: file.sourceTaskId,
          outputId: file.id,
          revision: file.revision,
          sha256: file.sha256,
          expectedRevision: last?.revision ?? 0,
        }),
      });
      if (!a.current()) return;
      localStorage.setItem(receiptKey(file, a.board), JSON.stringify(receipt));
      onPin({ kind: "output", id: receipt.id, title: receipt.name, version: String(receipt.revision) });
      toast?.("Saved in My files. Review sharing before attaching.", "success");
    } catch (e) {
      if (a.current()) toast?.(e instanceof Error ? e.message : "Could not transfer this version.", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="tt-review">
      <strong>
        {file.title} / Desktop v{file.revision}
      </strong>
      <p>
        Copy this revision to My files in {scope.teamName || "this workspace"}. Only the file is uploaded. It
        stays there if you cancel the task.
      </p>
      <small>
        {file.sizeBytes.toLocaleString()} bytes / SHA-256 {file.sha256.slice(0, 12)}…
      </small>
      <button type="button" disabled={busy || a.saving} onClick={() => void transfer()}>
        {busy
          ? "Transferring…"
          : last?.sha256 === file.sha256
            ? "Use transferred revision"
            : "Confirm transfer to OpenPond"}
      </button>
    </div>
  );
}

export function SharePins({
  actions: a,
  recipient,
  links,
}: {
  actions: Loaded;
  recipient: string;
  links: TeamTaskLink[];
}) {
  const { connection } = useContext(TaskScope)!;
  const toast = useAppToast();
  const [busy, setBusy] = useState(false);
  const [shared, mark] = useState<string[]>([]);
  async function grant(link: TeamTaskLink) {
    if (!connection || busy || !a.current()) return;
    setBusy(true);
    try {
      await apiFetch(connection, "/v1/team-chat/tasks/share-file", {
        method: "POST",
        body: JSON.stringify({
          teamId: a.board.teamId,
          fileId: link.id,
          revision: Number(link.version),
          recipientId: recipient,
        }),
      });
      if (a.current()) {
        mark((old) => [...old, link.id]);
        toast?.("File shared with " + a.name(recipient) + ".", "success");
      }
    } catch (e) {
      if (a.current()) toast?.(e instanceof Error ? e.message : "Could not share this file.", "error");
    } finally {
      setBusy(false);
    }
  }
  if (!recipient || recipient === a.board.userId) return null;
  return (
    <>
      {links
        .filter((l) => l.kind === "output" && l.version)
        .map((l) => (
          <div key={l.id} className="tt-review">
            <small>
              {l.title} / Pinned v{l.version}
            </small>
            {shared.includes(l.id) ? (
              <p>Shared with {a.name(recipient)}</p>
            ) : (
              <>
                <p>
                  Links require existing access. Granting access takes effect immediately and survives
                  cancellation.
                </p>
                <button type="button" disabled={busy || a.saving} onClick={() => void grant(l)}>
                  Grant {a.name(recipient)} view access
                </button>
              </>
            )}
          </div>
        ))}
    </>
  );
}
