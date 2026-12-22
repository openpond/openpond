import { useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { AgentSetupDialogFrame } from "../chat/AgentSetupDialogs";
import { agentRequest, type Directory, type AgentContext } from "./work-agent-directory";
import { AgentFileImport } from "./AgentFileImport";
import { WorkAgentBuilder, type FilePin } from "./WorkAgentBuilder";

type Suggestion = { id: string; source: string; files: FilePin[]; connection?: string };
type Rule = { id: string; name: string; active: boolean; count: number; maxBatches: number; expiresAt: string;
  company: string; period: string; maxUsd: number; reservedUsd: number };
type Page = {
  muted: string[]; suggestions: Suggestion[]; rules: Rule[];
  comparison: { id: string; name: string; version: number; prompt: string; callUsd: number; read?: string; readDigest?: string; modelId: string } | null;
};

export function AgentSuggestions({ context, directory, refresh }: {
  context: AgentContext; directory: Directory; refresh(): Promise<void>;
}) {
  const toast = useAppToast();
  const [busy, lock] = useState(false);
  const [review, open] = useState<Suggestion>();
  const [event, automate] = useState<Suggestion | null>();
  const [upload, target] = useState<Rule>();
  const page = useQuery({
    queryKey: ["agent-suggestions", connectionQueryScope(context.connection), context.owner],
    queryFn: ({ signal }) => agentRequest<Page>(context, "agents/suggestions", undefined, undefined, signal),
    gcTime: 0, retry: false, refetchInterval: 30000,
  });
  useErrorToast(page.error, { prefix: "Agent suggestions" });
  const data = page.data;
  if (!data) return null;
  async function act(body: object, key?: string) {
    if (busy) return;
    lock(true);
    try {
      await agentRequest(context, "agents/suggestions", body, key);
      automate(undefined);
      await page.refetch();
    } catch (e) { toast?.(e instanceof Error ? e.message : "Unable to update suggestions.", "error"); }
    finally { lock(false); }
  }
  const analyst = directory.tasks.find(d => d.templateId === "analyst" && d.access === "creator");
  const role = directory.templates.find(r => r.id === "analyst");
  const close = () => { open(undefined); automate(undefined); target(undefined); };
  return <>
    <details className="work-agent-form" open={data.suggestions.length > 0 || undefined}>
      <summary>Suggestions and upload rules ({data.suggestions.length})</summary>
      {data.suggestions.map(item => <div key={item.id}>
        <p>{item.connection ? item.connection + " has an approved read. Choose the operation in Connected apps." :
          item.files.map(f => f.name).join(", ") + " — review with Data Analyst?"}</p>
        <div className="scheduled-detail-actions">
          <button type="button" disabled={busy} onClick={() => open(item)}>{item.connection ? "Set up agent" : "Review once"}</button>
          {!!item.files.length && data.comparison && <button type="button" disabled={busy} onClick={() => automate(item)}>Automate</button>}
          <button type="button" disabled={busy} onClick={() => void act({ action: "dismiss", id: item.id })}>Dismiss</button>
        </div>
      </div>)}
      {data.rules.map(r => <div key={r.id}>
        <p>{r.name} / {r.company} / {r.period} / {r.count} of {r.maxBatches} batches / expires {new Date(r.expiresAt).toLocaleString()}</p>
        <small>Reserved up to USD {r.reservedUsd} of {r.maxUsd}</small>
        <div className="scheduled-detail-actions">
          {r.active && <button type="button" onClick={() => target(r)}>Upload to rule</button>}
          <button type="button" disabled={busy} onClick={() => void act({ action: "stop", id: r.id })}>Stop rule</button>
        </div>
      </div>)}
      {data.comparison ? <button type="button" className="training-button secondary" onClick={() => automate(null)}>New upload rule</button>
        : <small>Save Data Analyst with files or an approved read to automate comparisons.</small>}
      {["uploads", "connections"].map(source => <label key={source}>
        <input type="checkbox" checked={!data.muted.includes(source)} disabled={busy}
          onChange={e => void act({ action: "mute", source, muted: !e.target.checked })} /> Suggest after new {source}
      </label>)}
    </details>
    {(review || event !== undefined || upload) && createPortal(
      <AgentSetupDialogFrame busy={busy} error={null} title={upload?.name ?? (review ? "Review with an agent" : "Compare future uploads")}
        onClose={close}>
        {review && <WorkAgentBuilder context={context} directory={directory}
          initial={review.connection || analyst ? undefined : role} initialFiles={review.files}
          agent={review.connection ? undefined : analyst} done={async () => {
            await act({ action: "dismiss", id: review.id }); close(); await refresh();
          }} />}
        {event !== undefined && data.comparison && <RuleForm key={data.comparison.id} event={event}
          agent={data.comparison} busy={busy} approve={act} />}
        {upload && <>
          <p>Only the files you select here will start a private comparison for {upload.company}, {upload.period} using workspace credits.</p>
          <AgentFileImport context={context} scheduleId={upload.id} files={[]} change={() => {
            close(); void page.refetch(); void refresh();
          }} />
        </>}
      </AgentSetupDialogFrame>, document.body)}
  </>;
}

function RuleForm({ agent, event, busy, approve }: {
  agent: NonNullable<Page["comparison"]>; event: Suggestion | null; busy: boolean;
  approve(body: object, key: string): Promise<void>;
}) {
  const [key, reset] = useState(() => crypto.randomUUID());
  const [include, toggle] = useState(false);
  return <form className="work-agent-form" onChange={() => reset(crypto.randomUUID())} onSubmit={e => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    void approve({ action: "watch", definitionId: agent.id, readDigest:agent.readDigest, name: fields.get("name"), company: fields.get("company"),
      period: fields.get("period"), expiresAt: new Date(String(fields.get("expires"))).toISOString(),
      maxBatches: Number(fields.get("batches")), maxUsd: Number(fields.get("usd")), includeEvent: include ? event?.id : undefined }, key);
  }}>
    <strong>{agent.name} v{agent.version} / {agent.modelId} / OpenPond Cloud</strong>
    <p>{agent.prompt}</p>
    <p className="work-agent-prompt">{agent.read ? "Approved read " + agent.read : "Selected files only"}</p>
    <p>Only uploads to this named rule start work. Each batch creates one private task. Exceptions stay in your Activity.</p>
    <label className="scheduled-field">Upload destination<input name="name" required maxLength={80} /></label>
    <label className="scheduled-field">Company<input name="company" required maxLength={100} /></label>
    <label className="scheduled-field">Period<input name="period" required maxLength={100} /></label>
    <label className="scheduled-field">Expires within 90 days (local time)<input type="datetime-local" name="expires" required /></label>
    <label className="scheduled-field">Batch limit<input type="number" name="batches" required min={1} max={100} defaultValue={1} /></label>
    <label className="scheduled-field">Total model credit limit (USD)<input name="usd" type="number" min={Math.ceil(agent.callUsd * 100) / 100} max={1000} required step="0.01" /></label>
    <small>Each model call reserves up to USD {agent.callUsd}. A batch may need several calls. Actual usage is billed.</small>
    {event && <label><input type="checkbox" checked={include} onChange={e => toggle(e.target.checked)} />
      Also run once now on {event.files.map(f => f.name + " v" + f.version).join(", ")}</label>}
    <button className="training-button" type="submit" disabled={busy}>{include ? "Approve and run" : "Approve future uploads only"}</button>
  </form>;
}
