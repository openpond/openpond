import { AutomationExecutionPlanSchema, SavedWorkRecurrenceSchema, type ChatWorkflow, type Session } from "@openpond/contracts";
import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react";

import { api, type ClientConnection } from "../../api";
import { useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { registerDesktopNavigationGuard } from "../labs/lab-primary-tab-state";
import { DetailSection, ScheduleDetailPanel } from "./ScheduledWorkDetailParts";

const frequencyOptions = [
  { value: "daily", label: "Every day" }, { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }, { value: "once", label: "Once" },
];

function tomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

type PanelProps = Omit<ComponentProps<typeof ScheduleDetailPanel>, "children" | "kind" | "label">;

export function LocalAutomationEditor({ connection, initialPrompt, sourceSessionId, onCreated, workflow, ...panel }: PanelProps & {
  connection: ClientConnection;
  initialPrompt?: string;
  sourceSessionId?: string;
  onCreated: (id: string) => Promise<void>;
  workflow?: ChatWorkflow;
}) {
  const requestId = useRef<string | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [source, setSource] = useState(workflow?.sessionId ?? sourceSessionId ?? "");
  const [name, setName] = useState(workflow?.name ?? "");
  const [prompt, setPrompt] = useState(workflow?.prompt ?? initialPrompt ?? "");
  const [plan, setPlan] = useState(() => JSON.stringify(workflow?.executionPlan ?? { version: 1, delivery: { kind: "report-file" } }, null, 2));
  const [kind, setKind] = useState<string>(workflow?.recurrence.kind ?? "daily");
  const [date, setDate] = useState(() => workflow?.recurrence.startDate ?? tomorrow());
  const [time, setTime] = useState(workflow?.recurrence.localTime ?? "09:00");
  const [timeZone, setTimeZone] = useState(() => workflow?.recurrence.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useErrorToast(error, { prefix: "Automation" });
  const dirty = source !== (workflow?.sessionId ?? sourceSessionId ?? "") || name !== (workflow?.name ?? "") ||
    prompt !== (workflow?.prompt ?? initialPrompt ?? "") ||
    plan !== JSON.stringify(workflow?.executionPlan ?? { version: 1, delivery: { kind: "report-file" } }, null, 2) ||
    kind !== (workflow?.recurrence.kind ?? "daily") || date !== (workflow?.recurrence.startDate ?? tomorrow()) ||
    time !== (workflow?.recurrence.localTime ?? "09:00") || timeZone !== (workflow?.recurrence.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);

  useEffect(() => registerDesktopNavigationGuard(() =>
    !busy && (!dirty || window.confirm("Discard this automation draft?"))), [busy, dirty]);
  useEffect(() => {
    const controller = new AbortController();
    void api.desktopStartup(connection, controller.signal).then((bootstrap) => {
      if (!controller.signal.aborted) setSessions(bootstrap.sessions.filter((session) =>
        session.experience === "work" && !session.archived && !session.systemKind && !session.hiddenFromDefaultSidebar &&
        session.status !== "closed" && !["sandbox", "sandbox_template", "sandbox_app"].includes(session.workspaceKind ?? ""),
      ));
    }).catch((caught: unknown) => { if (!controller.signal.aborted) setError(caught); });
    return () => controller.abort();
  }, [connection]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const start = new Date(`${date}T12:00:00`);
      const recurrence = SavedWorkRecurrenceSchema.parse({
        version: 1, kind, startDate: date, localTime: time, timeZone, end: { kind: "never" },
        ...(kind === "weekly" ? { weekdays: [new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(start).toLowerCase()] } : {}),
        ...(kind === "monthly" ? { dayOfMonth: start.getDate() } : {}),
      });
      const executionPlan = AutomationExecutionPlanSchema.parse(JSON.parse(plan));
      if (workflow) {
        await api.updateChatWorkflow(connection, workflow.id, { name, prompt, recurrence, executionPlan });
        await onCreated(workflow.id);
        return;
      }
      requestId.current ??= crypto.randomUUID();
      const { workflow: createdWorkflow } = await api.createChatWorkflow(connection, {
        sessionId: source, name, prompt, recurrence, conversationMode: "new",
        clientRequestId: requestId.current, executionPlan,
      });
      await onCreated(createdWorkflow.id);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScheduleDetailPanel {...panel} kind="workflow" label="New local automation">
      <form onSubmit={publish}>
        <div className="scheduled-detail-header"><h2>{workflow ? "Edit local automation" : "New local automation"}</h2></div>
        <DetailSection title="Work setup">
          {workflow ? <p>{workflow.sessionTitle}</p> : (
            <DropdownSelect label="Source Work conversation" searchable value={source} onChange={setSource} disabled={busy || sessions.length === 0}
              options={[{ value: "", label: "Choose a Work conversation", disabled: true }, ...sessions.map((session) => ({
                value: session.id, label: `${session.title} (${session.modelRef?.modelId ?? session.provider})`,
              }))]} />
          )}
          {!workflow && sessions.length === 0 ? <p>Start a local Work conversation to choose its harness and project folder.</p> : null}
          <label className="scheduled-field"><span>Name</span><input required maxLength={180} value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="scheduled-field"><span>Prompt</span><textarea required maxLength={20_000} value={prompt} onChange={(event) => setPrompt(event.target.value)} /></label>
        </DetailSection>
        <DetailSection title="Schedule">
          <DropdownSelect label="Repeat" options={frequencyOptions} value={kind} onChange={setKind} disabled={busy} />
          <div className="scheduled-field-grid">
            <label className="scheduled-field"><span>Start date</span><input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
            <label className="scheduled-field"><span>Time</span><input required type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
            <label className="scheduled-field scheduled-field-wide"><span>Timezone</span><input required value={timeZone} onChange={(event) => setTimeZone(event.target.value)} /></label>
          </div>
        </DetailSection>
        <DetailSection title="Steps">
          <label className="scheduled-field"><span>Check and delivery settings (JSON)</span>
            <textarea spellCheck={false} maxLength={24_000} value={plan} onChange={(event) => setPlan(event.target.value)} />
          </label>
        </DetailSection>
        <div className="scheduled-detail-actions">
          <button disabled={busy || (!workflow && !sessions.some((session) => session.id === source))} type="submit">Publish local automation</button>
        </div>
      </form>
    </ScheduleDetailPanel>
  );
}
