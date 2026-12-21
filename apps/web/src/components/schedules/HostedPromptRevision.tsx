import { useImperativeHandle, useState, type Ref } from "react";
import type { AutomationActionPin, AutomationDraft } from "@openpond/contracts";
import { AutomationActionPicker, useAutomationActions } from "./AutomationActionPicker";
import { draftActions } from "./useCloudAutomationDraft";
import { agentRequest } from "./work-agent-directory";
import { api, type AutomationOwner, type ClientConnection } from "../../api";
import { useErrorToast } from "../../app/AppToastContext";
import { DetailSection } from "./ScheduledWorkDetailParts";
import type { ScheduledRow } from "./scheduleRowLogic";

type Props = {
  connection: ClientConnection;
  owner: AutomationOwner;
  row: { definition: Pick<ScheduledRow["definition"], "taskId" | "version"> };
  discardGuard: Ref<() => boolean>;
  refresh: () => Promise<void>;
  openChat?: (id: string) => void;
  published?: (id: string) => void;
};

/** Draft updates must not change the active schedule until explicitly published. */
export function HostedPromptRevision({ connection, owner, row, refresh, discardGuard, openChat, published }: Props) {
  const [draft, setDraft] = useState<AutomationDraft>();
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [pins, setPins] = useState<AutomationActionPin[]>([]);
  const [instruction, setInstruction] = useState("");
  const [turn, setTurn] = useState(() => crypto.randomUUID());
  const [example, setExample] = useState("");
  const [testTurn, setTestTurn] = useState(() => crypto.randomUUID());
  const catalog = useAutomationActions(connection, !!draft, owner, "", pins);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useErrorToast(error, { prefix: "Cloud automation" });
  const dirty = !!draft && (draft.source.name !== name.trim() || draft.source.markdown !== prompt ||
    JSON.stringify(pins) !== JSON.stringify(draftActions(draft.source)));
  const valid = Boolean(name.trim() && prompt.trim()) && !catalog.stale;
  useImperativeHandle(discardGuard, () => () => !busy && (!dirty || window.confirm("Discard unsaved prompt changes?")), [busy, dirty]);

  async function perform(action: "open" | "save" | "publish" | "author" | "test") {
    const taskId = row.definition.taskId;
    if (busy || !taskId) return;
    setBusy(true);
    setError(undefined);
    try {
      if (action === "open") {
        const { draft: current } = await api.automationDraft(connection, owner, taskId);
        if (current.activeVersionChanged || current.activeVersion !== row.definition.version) {
          throw new Error("The published version changed. Refresh Scheduled before editing.");
        }
        if (Object.entries(current.source.options ?? {}).some(([key, value]) => !["actions", "model"].includes(key) && Boolean(value))) {
          throw new Error("This draft has additional steps. Edit it in the original automation editor.");
        }
        setPins(draftActions(current.source));
        setDraft(current);
        setTestTurn(crypto.randomUUID());
        setTurn(crypto.randomUUID());
        setName(current.source.name);
        setPrompt(current.source.markdown);
      } else if (draft && valid) {
        const revision = { baseRevision: draft.revision, activeVersion: draft.activeVersion };
        if (action === "save" && dirty) {
          const result = await api.saveAutomationDraft(connection, owner, taskId, {
            ...revision, source: { ...draft.source, name: name.trim(), markdown: prompt, initialRecurrence: null,
              options: { ...draft.source.options, actions: pins } },
          });
          setDraft(result.draft);
          setTestTurn(crypto.randomUUID());
          setTurn(crypto.randomUUID());
        } else if (action === "publish" && draft.hasUnpublishedChanges && !dirty) {
          const result = await api.publishAutomationDraft(connection, owner, taskId, revision);
          setDraft(undefined);
          await refresh();
          published?.(result.definitionId);
        } else if ((action === "author" || action === "test") && openChat && !dirty) {
          const prompt = action === "test" ? example : instruction;
          if (!prompt.trim()) return;
          const clientRequestId = action === "test" ? testTurn : turn;
          const result = await agentRequest<{ conversationId: string }>({ connection, owner },
            "saved-work/drafts/" + taskId + "/turn",
            { ...revision, prompt, mode: action, clientRequestId }, clientRequestId);
          if (action === "test") {
            setExample("");
            setTestTurn(crypto.randomUUID());
          } else {
            setInstruction("");
            setTurn(crypto.randomUUID());
          }
          openChat(result.conversationId);
        }
      }
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  if (!draft) return <button type="button" className="training-button secondary"
    disabled={busy} onClick={() => void perform("open")}>Edit cloud prompt</button>;

  return <DetailSection title="Cloud draft">
    <p>{published ? "Publishing updates future conversations and new requests. Existing schedules and shared versions keep their original instructions."
      : "Publishing updates the active instructions. Agent schedules keep their approved version. Timing stays unchanged."}</p>
    <label className="scheduled-field"><span>Draft name</span>
      <input disabled={busy} value={name} maxLength={180} onChange={event => setName(event.target.value)} />
    </label>
    <label className="scheduled-field"><span>Draft instructions</span>
      <textarea rows={6} disabled={busy} value={prompt} maxLength={200_000} onChange={event => setPrompt(event.target.value)} />
    </label>
    <AutomationActionPicker catalog={catalog} change={setPins} disabled={busy} />
    {openChat && <details>
      <summary>Refine in Chat</summary>
      <p>Save your draft first. Chat uses workspace credits. Review edits here before publishing.</p>
      <label className="scheduled-field"><span>What should change?</span>
        <textarea maxLength={24000} disabled={busy} value={instruction}
          onChange={event => { setInstruction(event.target.value); setTurn(crypto.randomUUID()); }} />
      </label>
      <button type="button" className="training-button secondary" disabled={busy || dirty || !instruction.trim()}
        onClick={() => void perform("author")}>Send to Chat</button>
      <label className="scheduled-field"><span>Sample input</span>
        <textarea maxLength={24000} disabled={busy} value={example}
          onChange={event => { setExample(event.target.value); setTestTurn(crypto.randomUUID()); }} />
      </label>
      <p>Test the saved draft using only this example. Connected actions and delivery stay off.</p>
      <button type="button" className="training-button secondary" disabled={busy || dirty || !valid || !example.trim()}
        onClick={() => void perform("test")}>Test in Chat</button>
    </details>}
    {catalog.stale && !catalog.loading && <p>Remove or reattach unavailable actions before publishing.</p>}
    {!dirty && draft.hasUnpublishedChanges && <p role="status">Draft saved. The previous prompt is still active.</p>}
    <div className="scheduled-detail-actions">
      <button type="button" disabled={busy} onClick={() => {
        if (!dirty || window.confirm("Discard unsaved prompt changes?")) setDraft(undefined);
      }}>Close draft</button>
      <button type="button" disabled={busy || !valid || !dirty} onClick={() => void perform("save")}>Save draft</button>
      <button type="button" disabled={busy || !valid || dirty || !draft.hasUnpublishedChanges} onClick={() => void perform("publish")}>Publish changes</button>
    </div>
  </DetailSection>;
}
