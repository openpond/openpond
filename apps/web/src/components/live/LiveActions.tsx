import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LiveCommand, LiveDetail, LiveEvent, LiveQuestion } from "openpond-sdk";
import type { useLiveFeed } from "./useLiveFeed";

export type Draft = {
  thread: string;
  action: LiveCommand["action"];
  text: string;
  answers: Record<string, string[]>;
  form?: string;
  pending?: { body: string; requestId: string };
};

function Field({ question: q, values, onChange }: {
  question: LiveQuestion;
  values: string[];
  onChange(values: string[]): void;
}) {
  const [other, setOther] = useState(!q.options.length || values.some(v => !q.options.includes(v)));
  return <fieldset>
    <legend>{q.prompt}</legend>
    {q.options.map(option => <button type="button" key={option}
      aria-pressed={!other && values.includes(option)}
      onClick={() => {
        setOther(false);
        onChange(other || !q.multiple ? [option] : values.includes(option)
          ? values.filter(v => v !== option) : [...values, option]);
      }}>{option}</button>)}
    {q.allowOther && q.options.length > 0 && <button type="button" aria-pressed={other}
      onClick={() => { if (!other) { setOther(true); onChange([]); } }}>Write your own answer</button>}
    {other && q.allowOther && <textarea aria-label={q.prompt} rows={2} maxLength={1000}
      value={values[0] ?? ""} onChange={e => onChange([e.currentTarget.value])} />}
  </fieldset>;
}

export function LiveActions({ event, drafts, act, busy }: {
  event: LiveEvent;
  drafts: Map<string, Draft>;
  act: ReturnType<typeof useLiveFeed>["act"];
  busy: boolean;
}) {
  const [draft, setDraft] = useState(() => drafts.get(event.id));
  const [detail, setDetail] = useState<LiveDetail>();
  const { id, thread, ref, revision, payload, actions } = event;
  const target = { id, thread, ref, revision };
  const has = (name: LiveEvent["actions"][number]) => actions.includes(name);
  const enabled = has("answer") || has("questions");
  const questions = enabled ? detail?.questions ?? payload?.questions : undefined;
  const inspect = async (action: "questions" | "view") => {
    const result = await act({ ...target, action, requestId: crypto.randomUUID() });
    if (result && !("receipt" in result)) setDetail(prev => ({ ...prev, ...result }));
  };
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;
  useEffect(() => {
    if (enabled && event.source === "local") void inspectRef.current("questions");
    if (!enabled) setDetail(prev => prev && { ...prev, questions: undefined });
  }, [enabled, event.source, id]);
  const update = (next?: Draft) => {
    if (next) drafts.set(id, next);
    else drafts.delete(id);
    setDraft(next);
  };
  const composer = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    if (!draft) return;
    const frame = requestAnimationFrame(() => composer.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [draft?.action]);
  const start = (action: Draft["action"]) =>
    update({ thread, action, text: "", answers: {}, form: JSON.stringify(questions) });

  const validForm = questions && draft?.form === JSON.stringify(questions);
  const complete = draft && has(draft.action) && (draft.action === "stop" ||
    (draft.action === "answer" ? validForm && questions.every(q => !!draft.answers[q.id]?.[0]?.trim()) :
      !!draft.text.trim()));
  const send = async () => {
    if (!complete || !draft || busy) return;
    const command: LiveCommand = draft.action === "answer"
      ? { ...target, action: "answer", answers: draft.answers, requestId: crypto.randomUUID() }
      : draft.action === "stop"
        ? { ...target, action: "stop", requestId: crypto.randomUUID() }
        : { ...target, action: draft.action, text: draft.text.trim(), requestId: crypto.randomUUID() };
    const body = JSON.stringify({ ...command, requestId: undefined });
    if (draft.pending?.body === body) command.requestId = draft.pending.requestId;
    update({ ...draft, pending: { body, requestId: command.requestId } });
    const receipt = await act(command);
    if (receipt && "receipt" in receipt) update();
  };
  const author = payload?.author || event.actor;
  const destination = payload?.destination || event.thread;
  const labels = {
    reply: event.source === "chat" && event.type === "agent.question"
      ? "Take over in " + destination
      : (event.channel ? "Reply in " : "Reply to ") + destination,
    answer: "Answer " + author,
    steer: "Steer " + destination, stop: "Stop turn in " + destination,
  };
  return <>
    {event.source === "local" && event.type === "agent.question" && !has("answer") && !has("open") &&
      <p>Answer in the original local session.</p>}
    {has("view") && detail?.view && <p dir="auto">{detail.view}</p>}
    {draft ? <fieldset ref={composer} disabled={busy} className="live-compose">
      <legend>{labels[draft.action]}</legend>
      {draft.action === "reply" && event.source === "chat" && event.type === "agent.question" &&
        <p>Your channel reply closes this request for the agent.</p>}
      {draft.action === "answer" && validForm && questions.map(q =>
        <Field key={q.id} question={q} values={draft.answers[q.id] ?? []}
          onChange={values => update({ ...draft, answers: { ...draft.answers, [q.id]: values } })} />)}
      {(draft.action === "reply" || draft.action === "steer") && <textarea autoFocus
        aria-label={labels[draft.action]} value={draft.text} maxLength={4000} rows={2}
        onChange={e => update({ ...draft, text: e.currentTarget.value })} />}
      <div className="live-controls">
        {draft.action === "answer" && enabled && !questions && <button onClick={() => void inspect("questions")}>Reload question</button>}
        <button type="button" className="live-submit" disabled={!complete} onClick={() => void send()}>
          {draft.action === "stop" ? "Confirm stop" : draft.action === "answer" ? "Send answers"
            : draft.action === "reply" ? "Send reply" : "Send guidance"}
        </button>
        <button type="button" onClick={() => update()}>Cancel</button>
      </div>
    </fieldset> : <>
      {questions?.map(q => <p key={q.id}>{q.prompt}
        {!has("answer") && q.options.length > 0 && <span> ({q.options.join(", ")})</span>}
      </p>)}
      <div className="live-controls">
        {enabled && !questions && <button disabled={busy} onClick={() => void inspect("questions")}>Load question</button>}
        {(["reply", "answer", "steer", "stop"] as const).map(action =>
          has(action) && (action !== "answer" || questions) &&
          <button type="button" key={action} disabled={busy} onClick={() => start(action)}>{labels[action]}</button>)}
        {has("view") && <button disabled={busy} onClick={() => void inspect("view")}>View current step</button>}
      </div>
    </>}
  </>;
}
