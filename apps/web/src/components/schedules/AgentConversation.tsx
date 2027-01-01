import { useWorkDraft } from "../../lib/work-draft";
import { AgentFilePicker, type FilePin } from "./WorkAgentBuilder";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { agentRequest, type AgentContext, type WorkAgent } from "./work-agent-directory";

type Contact = { conversationId: string; profileAgentId: string; definitionId: string };
type ChatDraft = {
  prompt: string;
  files: FilePin[];
  requestId: string;
  submitted?: {
    conversationId: string; expectedAgentDefinitionId: string; agentTimeZone: string;
    profileAgentId?: string; textOnly?: boolean;
  };
};
type Pending = { id: string; kind: string; title: string; detail?: string; options?: string[] };
type Decision = { decision: "accepted" | "declined" } | { value: string };
function WaitForm({ wait, busy, send }: { wait: Pending; busy: boolean; send(value: Decision): void }) {
  const [answer, reply] = useState("");
  return <fieldset className="work-agent-form" disabled={busy}>
    <legend>{wait.title}</legend>{wait.detail && <p>{wait.detail}</p>}
    {wait.kind === "approval" ? <div className="scheduled-detail-actions">
      <button type="button" className="training-button" onClick={() => send({decision:"accepted"})}>Approve</button>
      <button type="button" className="training-button secondary" onClick={() => send({decision:"declined"})}>Decline</button>
    </div> : wait.options?.length ? wait.options.map(option =>
      <button key={option} type="button" className="training-button secondary" onClick={() => send({value: option})}>{option}</button>
    ) : <><textarea aria-label={"Reply to " + wait.title} value={answer} onChange={e => reply(e.target.value)} />
      <button type="button" className="training-button" disabled={!answer.trim()} onClick={() => send({value: answer})}>Reply</button></>}
  </fieldset>;
}
type Transcript = {
  id: string; agentDefinitionId: string; profileAgentId: string; agentEnabled?: boolean; cursor?: string;
  agentTextOnly?: boolean;
  messages: { id: string; role: string; text: string }[];
  activeTurn?: { id: string; status: string; errorText?: string;
    wait?: Pending };
  agentRuns?: { turnId: string; wait?: Pending; id: string; name: string; taskTitle?: string; actionId: string; actionLabel?: string; conversationId: string; status: string; needsReview?: boolean }[];
};

export function AgentConversation({ agent, context, open, readOnly, refresh }: {
  readOnly: boolean;
  agent: Pick<WorkAgent, "id" | "definitionId" | "name" | "agentEnabled" | "inbox" | "textOnly">; context: AgentContext; open(id: string): void; refresh(): Promise<void>;
}) {
  const toast = useAppToast();
  const [draft, saveDraft, clearSubmitted] = useWorkDraft<ChatDraft>([
    "agent-chat", context.owner.teamId, context.owner.actorId, agent.id,
  ]);
  const { prompt = "", files = [] } = draft ?? {};
  function compose(text: string, selection: FilePin[]) {
    saveDraft(text || selection.length ? { prompt: text, files: selection, requestId: crypto.randomUUID() } : null);
  }
  const [importing, setImporting] = useState(false);
  const [busy, sending] = useState(false);
  const [sendError, report] = useState<unknown>();
  useErrorToast(sendError, { fallback: "Could not send. Try again." });
  const lock = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const scope = [connectionQueryScope(context.connection), context.owner, agent.definitionId, readOnly];
  const binding = useQuery({
    queryKey: ["agent-inbox", ...scope], enabled: !readOnly, retry: false, gcTime: 0, staleTime: Infinity,
    queryFn: ({ signal }) => agentRequest<Contact>(context, "agents/" + agent.definitionId + "/inbox", {}, undefined, signal),
  });
  const contact = readOnly && agent.inbox
    ? { ...agent.inbox, definitionId: agent.definitionId }
    : binding.data;
  const path = "agent-chat/conversations/" + contact?.conversationId;
  const transcript = useQuery<Transcript>({
    queryKey: ["agent-chat", ...scope, contact?.conversationId, contact?.profileAgentId], enabled: !!contact, gcTime: 0, retry: false,
    refetchInterval: query => {
      if (query.state.error) return 12000;
      const turn = query.state.data?.activeTurn;
      return turn && ["queued", "running", "retry_scheduled"].includes(turn.status) ? 1600 : 12000;
    },
    queryFn: async ({signal}) => {
      const data = await agentRequest<Transcript>(context, path, undefined, undefined, signal);
      if (data.profileAgentId !== contact?.profileAgentId || data.agentDefinitionId !== contact?.definitionId || data.id !== contact?.conversationId)
        throw new Error("Reopen this agent to continue.");
      return data;
    },
  });
  useErrorToast(binding.error ?? transcript.error, { prefix: "Agent chat" });
  const data = transcript.data;
  const turn = data?.activeTurn;
  const textOnly = agent.textOnly === true || data?.agentTextOnly === true;
  const paused = readOnly || data?.agentEnabled === false || agent.agentEnabled === false;
  const wait = textOnly || paused ? undefined : turn?.wait;
  const overLimit = textOnly && prompt.trim().length > 512;
  const active = !!turn && ["queued", "running", "retry_scheduled"].includes(turn.status);
  const needsReview = draft?.submitted && data && (
    draft.submitted.conversationId !== data.id ||
    (draft.submitted.profileAgentId !== undefined && draft.submitted.profileAgentId !== data.profileAgentId) ||
    (draft.submitted.textOnly !== undefined && draft.submitted.textOnly !== textOnly) ||
    (textOnly && !draft.submitted.textOnly && draft.submitted.expectedAgentDefinitionId !== data.agentDefinitionId)
  );
  // The final allowed request may have succeeded before the connection dropped.
  // Replay only its pinned text payload. The server checks the original ID and
  // content before enforcing the current definition and remaining allowance.
  const canRecover = textOnly && draft?.submitted?.textOnly === true && !needsReview;
  const canSend = !!prompt.trim() && !needsReview && !overLimit && !(textOnly && files.length) &&
    ((!paused && !active) || canRecover) && !busy && !wait && !importing;
  const read = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (paused || !data?.cursor || read.current === data.cursor || transcript.error) return;
    const markRead = () => {
      if (document.visibilityState !== "visible" || read.current === data.cursor) return;
      read.current = data.cursor;
      void agentRequest(context, "agents/" + data.agentDefinitionId + "/inbox",
        { conversationId: data.id, readThrough: data.cursor }).catch(() => {
          if (read.current === data.cursor) read.current = undefined;
        });
    };
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => document.removeEventListener("visibilitychange", markRead);
  }, [context, data, paused, transcript.error, transcript.dataUpdatedAt]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [data?.messages.length, wait?.id]);
  async function submit(response?: { turnId: string; waitId: string; body: Decision }) {
    if (lock.current || !data || (response ? paused : !canSend)) return;
    lock.current = true;
    sending(true);
    report(undefined);
    try {
      if (response) {
        await agentRequest(context, "agent-chat/turns/" + response.turnId + "/waits/" + response.waitId + "/resolve",
          response.body);
        void refresh().catch(() => toast?.("Refresh Activity for the latest status.", "error"));
      } else if (canSend && draft) {
        // An unanswered POST may have succeeded. Pin its route and payload
        // before sending. Only an edit starts a new request.
        const submitted = draft.submitted ?? {
          conversationId: data.id,
          profileAgentId: data.profileAgentId, textOnly,
          expectedAgentDefinitionId: data.agentDefinitionId,
          agentTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        };
        const attempt = { ...draft, submitted };
        if (!draft.submitted) saveDraft(attempt);
        await agentRequest(context, path + "/turns", {
          prompt: prompt.trim(),
          expectedAgentDefinitionId: submitted.expectedAgentDefinitionId,
          agentTimeZone: submitted.agentTimeZone,
          agentFiles: files.map(({id, version}) => ({id, version})),
        }, draft.requestId);
        clearSubmitted(attempt);
      }
      await transcript.refetch();
    } catch (error) {
      report(error);
    } finally { lock.current = false; sending(false); }
  }
  if (binding.error || transcript.error) return <button type="button" className="training-button secondary"
    onClick={() => void (binding.error ? binding : transcript).refetch()}>Reload conversation</button>;
  if (!data) return <p role="status">Opening conversation…</p>;
  return <section className="agent-conversation" aria-label={agent.name + " conversation"}>
    <div ref={log} role="log" aria-live="polite">
      {data.messages.map(message => <p key={message.id}><strong>{message.role === "user" ? "You" : agent.name}</strong>
        {"\n"}{message.text}</p>)}
      {turn?.status === "failed" && <p role="alert">{turn.errorText || "The last request failed."}</p>}
      {active && <p role="status">Working…</p>}
    </div>
    {!textOnly && data.agentRuns?.filter((run, index) => index < 5 || run.wait).map(run => <div key={run.id}>
      <button type="button" className="scheduled-open-chat"
        onClick={() => open(run.conversationId)}>{run.name} / {run.taskTitle || run.actionLabel || run.actionId} / {run.needsReview ? "Needs review" : run.status.replaceAll("_"," ")} →</button>
      {!paused && run.wait && <WaitForm key={run.wait.id} wait={run.wait} busy={busy}
        send={body => void submit({turnId: run.turnId, waitId: run.wait!.id, body})} />}
    </div>)}
    {wait && turn && <WaitForm key={wait.id} wait={wait} busy={busy}
      send={body => void submit({turnId: turn.id, waitId: wait.id, body})} />}
    {paused ? <>
      <p role="status">Chat is paused. You can still read this conversation.</p>
      {canRecover && <button type="button" className="agent-inline-action" disabled={!canSend}
        title={prompt} onClick={() => void submit()}>Retry last message</button>}
    </> : <>
      {textOnly ? <>
        <small>Text only, up to 512 characters. Files and actions are unavailable for this chat.</small>
        {!!files.length && <button type="button" className="training-button secondary" disabled={busy}
          onClick={() => compose(prompt, [])}>Remove files from draft</button>}
      </> : <fieldset disabled={busy || !!wait} className="work-agent-form">
        <AgentFilePicker context={context} files={files} onPending={setImporting} change={next => compose(prompt, next)} />
        {!!files.length && <small>These files apply to this message only.</small>}
      </fieldset>}
      <form className="scheduled-field" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <textarea rows={3} maxLength={200000} aria-label={"Ask " + agent.name} placeholder={"Ask " + agent.name}
          value={prompt} disabled={busy || !!wait || importing} onChange={e => compose(e.target.value, files)} onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault(); e.currentTarget.form?.requestSubmit();
            }
          }} />
        {overLimit && <small role="status">Shorten your question to 512 characters or fewer.</small>}
        {needsReview && <small role="status">The agent or conversation changed. Check the history for your last message.
          To send a new request, edit the draft first.</small>}
        <button type="submit" className="training-button" disabled={!canSend}>
          {draft?.submitted && !busy ? "Retry" : "Send"}</button>
      </form>
    </>}
  </section>;
}
