import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChatModelRef } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { useWorkDraft } from "../../lib/work-draft";
import { CirclePlus } from "../icons";
import { launchProjectAgent, projectAgentPath, type ProjectAgentCatalog } from "../ponder/project-agents";
import { AgentNameForm } from "./AgentNameForm";
import { DetailSection } from "./ScheduledWorkDetailParts";

type Conversation = {
  id: string; name: string; modelRef: ChatModelRef | null;
  messages: { id: string; requestId: string; prompt: string; answer: string; status: "pending" | "completed" | "failed" }[];
};

export function ProjectConversationDirectory({ catalog, select }: { catalog: ProjectAgentCatalog; select(key: string): void }) {
  return <section className="work-agent-directory" aria-label="Private project agents">
    <header>
      <strong>My agents on this computer</strong>
      <button type="button" aria-label="New project agent" className="scheduled-icon-button"
        onClick={() => select("work-agent:new")}><CirclePlus size={16} /></button>
    </header>
    <div className="work-agent-list">
      {catalog.chats.map(item => <button type="button" key={item.id} onClick={() => select("work-agent:" + item.id)}>
        <span>{item.name}<small>{catalog.projectName}</small></span>
      </button>)}
    </div>
  </section>;
}

export function ProjectConversation({ connection, catalog, selection, projectKey, created }: {
  connection: ClientConnection; catalog: ProjectAgentCatalog; selection: string; projectKey: string; created(id: string): void;
}) {
  const creating = selection === "new";
  const scope = ["project-dialogue", catalog.scopeId, projectKey, catalog.projectCreatedAt, selection];
  const [draft, save, clearSubmitted] = useWorkDraft<{ requestId: string; text: string; submittedModel?: ChatModelRef }>(scope);
  const text = draft?.text ?? "";
  const edit = (text: string) => save(text ? { requestId: crypto.randomUUID(), text } : null);
  const path = projectAgentPath(projectKey, selection, "conversation");
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState<unknown>();
  const chat = useQuery<Conversation>({
    queryKey: [connectionQueryScope(connection), ...scope],
    enabled: !creating, retry: false, gcTime: 0,
    refetchInterval: query => query.state.data?.messages.some(message => message.status === "pending") ? 1500 : 12000,
    queryFn: ({signal}) => apiFetch<Conversation>(connection, path, { signal }),
  });
  useErrorToast(error ?? chat.error);
  const data = chat.isError ? undefined : chat.data;
  const pending = data?.messages.some(message => message.status === "pending");
  const latest = data?.messages.at(-1);
  const submitted = draft?.submittedModel;
  const modelChanged = submitted && (submitted.providerId !== data?.modelRef?.providerId ||
    submitted.modelId !== data?.modelRef?.modelId);
  // A lost POST response can be recovered from the admitted input, even after a restart.
  useEffect(() => {
    if (submitted && data?.messages.some(row => row.requestId === draft.requestId)) clearSubmitted(draft);
  }, [data, draft, submitted, clearSubmitted]);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [latest?.id, latest?.status]);
  async function submit() {
    if (!draft || !text.trim() || lock.current || (!creating && (!data?.modelRef || pending || modelChanged))) return;
    lock.current = true;
    setBusy(true);
    report(undefined);
    try {
      if (creating) {
        const result = await launchProjectAgent(connection, {
          projectKey, scopeId: catalog.scopeId, projectCreatedAt: catalog.projectCreatedAt,
          requestId: draft.requestId, name: text.trim(),
        });
        clearSubmitted(draft);
        created(result.id);
      } else if (data?.modelRef) {
        const attempt = { ...draft, submittedModel: submitted ?? data.modelRef };
        if (!submitted) save(attempt);
        await apiFetch(connection, path, {
          method: "POST", body: JSON.stringify({ prompt: text.trim(), modelRef: attempt.submittedModel, requestId: draft.requestId }),
        });
        clearSubmitted(attempt);
        await chat.refetch();
      }
    } catch (cause) { report(cause); }
    finally { setBusy(false); lock.current = false; }
  }
  if (creating) return <DetailSection title="New project agent">
    <AgentNameForm name={text} change={edit} busy={busy} create={() => void submit()}
      target={"On this computer in " + catalog.projectName + "."} />
  </DetailSection>;
  if (!data) return chat.isError ? <button className="training-button secondary" type="button"
    onClick={() => void chat.refetch()}>Reconnect to this computer</button> : <p role="status">Opening conversation…</p>;
  return <DetailSection title={data.name}>
    <section className="agent-conversation" aria-label={data.name + " conversation"}>
      <small>This computer / {catalog.projectName}</small>
      <div role="log" ref={log} aria-live="polite">
        <p>Hi, I’m {data.name}. What would you like help with first?</p>
        {data.messages.map(row => <div key={row.id}>
          <p><strong>You</strong>{"\n"}{row.prompt}</p>
          {row.answer && <p><strong>{data.name}</strong>{"\n"}{row.answer}</p>}
          {row.status === "pending" && <p role="status">Working…</p>}
          {row.status === "failed" && <p>Message failed</p>}
        </div>)}
      </div>
      {data.modelRef ? <>
        <small>Text goes to {data.modelRef.providerId} / {data.modelRef.modelId}. Provider charges may apply. No files or tools.</small>
        <form className="scheduled-field" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <textarea rows={3} maxLength={16000} disabled={busy} value={text} aria-label={"Ask " + data.name}
            placeholder={"Ask " + data.name} onChange={event => edit(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault(); event.currentTarget.form?.requestSubmit();
              }
            }} />
          {latest?.status === "failed" && !text && <button className="training-button secondary" type="button"
            onClick={() => edit(latest.prompt)}>Edit and retry</button>}
          {modelChanged && <small>The model changed. Review the new provider and edit your message before sending.</small>}
          <button className="training-button" type="submit" disabled={busy || pending || modelChanged || !text.trim()}>
            {submitted && !busy ? "Retry" : "Send"}</button>
        </form>
      </> : <p>Saved as draft. Open Chief, choose Set up local Chief and select a text model from your provider. Choose Start locally to enable chat.</p>}
    </section>
  </DetailSection>;
}
