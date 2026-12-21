import { useEffect, useState, useRef } from "react";
import { useErrorToast } from "../../app/AppToastContext";
import { agentRequest, type AgentContext } from "./work-agent-directory";
import type { FilePin } from "./WorkAgentBuilder";

type Entry = { index: number; name: string; size: number; eligible: boolean };
type Upload = { input: { id: string }; upload: { url: string; method: string; headers: Record<string, string> } };

export function AgentFileImport({ context, files, change, scheduleId, onPending }: {
  scheduleId?: string;
  onPending?(value: boolean): void;
  context: AgentContext; files: FilePin[]; change(files: FilePin[]): void;
}) {
  const [pending, show] = useState<{ id: string; entries: Entry[] }>();
  const [selection, select] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState<unknown>();
  const [note, edit] = useState("");
  const [title, rename] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  useErrorToast(error, { prefix: "Import" });

  const unfinished = busy || !!pending || !!note.trim();
  useEffect(() => { onPending?.(unfinished); }, [unfinished, onPending]);

  async function transfer(file?: File) {
    if (busy) return;
    setBusy(true);
    report(undefined);
    try {
      if (file) {
        if (!file.size || file.size > 10_000_000) throw new Error("Choose a file between 1 byte and 10 MB.");
        const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const { input, upload } = await agentRequest<Upload>(context, "work-inputs", {
          name: file.name, contentType: file.type || "application/octet-stream", sizeBytes: file.size,
          sha256Base64: btoa(String.fromCharCode(...new Uint8Array(hash))),
        });
        const uploaded = await fetch(upload.url, {
          method: upload.method, headers: upload.headers, body: file, credentials: "omit", redirect: "error",
        });
        if (!uploaded.ok) throw new Error("Upload failed. Try again.");
        const path = "work-inputs/" + encodeURIComponent(input.id);
        await agentRequest(context, path + "/finalize", {});
        const { entries } = await agentRequest<{ entries: Entry[] }>(context, path + "/import", {});
        show({ id: input.id, entries });
        select(entries.length === 1 && entries[0]?.eligible ? [entries[0].index] : []);
      } else if (pending && selection.length) {
        const result = await agentRequest<{ files: FilePin[] }>(context,
          "work-inputs/" + encodeURIComponent(pending.id) + "/import", { selection, scheduleId });
        change([...files, ...result.files.filter(pin => !files.some(f => f.id === pin.id))]);
        show(undefined);
        edit("");
        rename("");
      }
    } catch (cause) { report(cause); }
    finally { setBusy(false); }
  }

  return <fieldset className="work-agent-form" disabled={busy}>
    <input hidden ref={picker} type="file" accept=".zip,.csv,.tsv,.pdf,.xlsx,.docx,.pptx,.md,.txt,.json,.png,.jpg,.jpeg"
      onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void transfer(file); }} />
    {!scheduleId && !pending && <details><summary>Project brief</summary>
      <label className="scheduled-field">Note title
        <input value={title} maxLength={140} placeholder="Project brief" onChange={e => rename(e.target.value)} />
      </label>
      <label className="scheduled-field">Paste or edit project context
        <textarea rows={5} value={note} maxLength={16000} onChange={e => edit(e.target.value)} />
      </label>
      <button type="button" className="training-button secondary" disabled={!note.trim() || files.length >= 39}
        onClick={() => void transfer(new File([note], (title.trim() || "Project brief") + ".md", { type: "text/markdown" }))}>
        Review and save in My files
      </button>
    </details>}
    {!pending ? <button type="button" className="training-button secondary" disabled={files.length >= 39 || !!note.trim()}
      onClick={() => picker.current?.click()}>{busy ? "Uploading…" : "Upload file or ZIP for private review"}</button> : <>
      <p>Choose what to save in My files. Up to 10 MB expanded.</p>
      {pending.entries.map(entry => <label key={entry.index}>
        <input type="checkbox" checked={selection.includes(entry.index)}
          disabled={!entry.eligible || (!selection.includes(entry.index) && files.length + selection.length >= 39)}
          onChange={e => select(e.target.checked ? [...selection, entry.index] : selection.filter(id => id !== entry.index))} />
        {entry.name} / {entry.eligible ? Math.ceil(entry.size / 1024) + " KB" : "Skipped"}
      </label>)}
      <div className="scheduled-detail-actions">
        <button type="button" disabled={!selection.length || files.length + selection.length > 39}
          onClick={() => void transfer()}>{scheduleId ? "Import and run comparison" : "Import selected"}</button>
        <button type="button" onClick={() => show(undefined)}>Cancel</button>
      </div>
    </>}
  </fieldset>;
}
