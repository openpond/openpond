import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { TaskAutomationEditor } from "./TaskAutomationEditor";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { AutomationMessageDeliverySchema, LocalAutomationPreviewRequestSchema,
  type ChatWorkflow, type LocalAutomationMcpTool, type LocalAutomationPreview, type Session } from "@openpond/contracts";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ComponentProps, type FormEvent, type Ref } from "react";
import { api, type ClientConnection } from "../../api";
import { localAutomationDrafts } from "../../api/local-automation-drafts";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { sessionInWorkProject } from "../../lib/project-work-attribution";
import { CreationDialog } from "../dialogs/CreationDialog";
import { DropdownSelect } from "../DropdownSelect";
import { X } from "../icons";
import { desktopRouteFromLocation, registerDesktopNavigationGuard } from "../labs/lab-primary-tab-state";
import { AutomationDraftSteps } from "./AutomationDraftSteps";
import { checkOptions, checkPlan, deliveryOptions, initialSteps, inspectMissing, proposalSteps, publishedPlan, type DraftSteps } from "./local-automation-draft-fields";
import { DetailField, DetailSection, ScheduleDetailPanel } from "./ScheduledWorkDetailParts";

import { automationTiming, frequencyOptions } from "./automation-timing";
import { draftActions, useCloudAutomationDraft } from "./useCloudAutomationDraft";
import type { AutomationActionPin } from "@openpond/contracts";
import { AutomationActionPicker, useAutomationActions } from "./AutomationActionPicker";

function tomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function supportsDraft(session: Session | undefined) {
  return session?.provider === "openpond" || (session?.provider === "codex" && Boolean(session.modelRef?.modelId));
}

function useDraftRead<T>(active: boolean, read: (signal: AbortSignal) => Promise<T>, onError: (error: unknown) => void) {
  const [result, setResult] = useState<{ read: typeof read; data: T }>();
  useEffect(() => {
    if (!active || result?.read === read) return;
    const controller = new AbortController();
    void read(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ read, data });
    }).catch((error: unknown) => { if (!controller.signal.aborted) onError(error); });
    return () => controller.abort();
  }, [active, onError, read, result]);
  return result?.read === read ? result.data : undefined;
}

function useMcpTools(active: boolean, connection: ClientConnection, sessionId: string, name: string, onError: (error: unknown) => void): LocalAutomationMcpTool[] {
  const read = useCallback(async (signal: AbortSignal) =>
    (await localAutomationDrafts.tools(connection, { sessionId, connection: name }, signal)).tools, [connection, sessionId, name]);
  return useDraftRead(active && Boolean(sessionId && name), read, onError) ?? [];
}

type PanelProps = Omit<ComponentProps<typeof ScheduleDetailPanel>, "children" | "kind" | "label">;

type AutomationProps = PanelProps & {
  active: boolean;
  connection: ClientConnection;
  discardGuard: Ref<() => boolean>;
  initialPrompt?: string;
  reuse?: boolean;
  taskAutomation?: boolean;
  hostedAvailable: boolean;
  onHostedCreated: (teamId: string, id: string) => Promise<void>;
  sourceSessionId?: string;
  onCreated: (id: string) => Promise<void>;
  workflow?: ChatWorkflow;
  onTaskSaved: () => void;
};

type Mode = "schedule" | "tasks";

export function LocalAutomationEditor({ taskAutomation, ...props }: AutomationProps) {
  const [mode, setMode] = useState<Mode>(taskAutomation ? "tasks" : "schedule");
  return <AutomationForm key={mode} {...props} mode={mode} setMode={setMode} />;
}

function AutomationForm({
  active: visible, connection, discardGuard, initialPrompt, sourceSessionId, reuse, hostedAvailable,
  onHostedCreated, onCreated, workflow, onTaskSaved, mode, setMode, ...panel
}: AutomationProps & { mode: Mode; setMode: (mode: Mode) => void }) {
  const tasks = useTeamTasks();
  const [taskDirty, setTaskDirty] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  const taskLocked = mode === "tasks" && (taskBusy || !!tasks?.saving);
  const active = visible && mode === "schedule";
  const { projectKey, scope, workspaceName } = useProjectMemberships();
  const [target, setTarget] = useState<"desktop" | "cloud">("desktop");
  const cloud = target === "cloud";
  const owner = hostedAvailable && scope?.teamId && scope.actorId && !projectKey
    ? { actorId: scope.actorId, teamId: scope.teamId } : null;
  const hosted = useCloudAutomationDraft(connection, owner, active && cloud);
  useErrorToast(hosted.error, { enabled: active && cloud, prefix: "Cloud drafts" });
  const requestId = useRef<string | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const [source, setSource] = useState(workflow?.sessionId ?? sourceSessionId ?? "");
  const [name, setName] = useState(workflow?.name ?? "");
  const [prompt, setPrompt] = useState(workflow?.prompt ?? initialPrompt ?? "");
  const [steps, setSteps] = useState(() => initialSteps(workflow));
  const [kind, setKind] = useState<string>(workflow?.recurrence.kind ?? "daily");
  const [date, setDate] = useState(() => workflow?.recurrence.startDate ?? tomorrow());
  const [time, setTime] = useState(workflow?.recurrence.localTime ?? "09:00");
  const [timeZone, setTimeZone] = useState(() => workflow?.recurrence.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [editing, setEditing] = useState(!initialPrompt || Boolean(workflow) || !!reuse);
  const [busy, setBusy] = useState<"preview" | "enable" | "save" | null>(null);
  const [proposing, setProposing] = useState(false);
  const [proposalSource, setProposalSource] = useState(initialPrompt && !reuse ? sourceSessionId : undefined);
  const [preview, setPreview] = useState<LocalAutomationPreview>();
  const [fixture, setFixture] = useState("");
  const [error, setError] = useState<unknown>();
  useErrorToast(error, { enabled: active, prefix: "Automation" });
  const readSessions = useCallback(async (signal: AbortSignal) => {
    const bootstrap = await api.desktopStartup(connection, signal);
    return bootstrap.sessions.filter(session => session.experience === "work" && !session.archived && !session.systemKind &&
      !session.hiddenFromDefaultSidebar && session.status !== "closed" &&
      !["sandbox", "sandbox_template", "sandbox_app"].includes(session.workspaceKind ?? ""));
  }, [connection]);
  const readConnections = useCallback(async (signal: AbortSignal) =>
    (await localAutomationDrafts.connections(connection, signal)).connections, [connection]);
  const sessions = useDraftRead(active && !cloud, readSessions, setError) ?? [];
  const connections = useDraftRead(active && !cloud, readConnections, setError) ?? [];
  const eligibleSessions = sessions.filter(session => !projectKey || sessionInWorkProject(session, projectKey, scope));
  const selected = (workflow ? sessions : eligibleSessions).find((session) => session.id === source);
  const oldPlan = workflow?.executionPlan;
  const legacyPlan = oldPlan && oldPlan.workMode !== "compose" ? oldPlan : undefined;
  const [localPins, setLocalPins] = useState<AutomationActionPin[]>(oldPlan?.actions ?? []);
  const [cloudPins, setCloudPins] = useState<AutomationActionPin[]>([]);
  const pins = cloud ? cloudPins : localPins;
  const changePins = (next: AutomationActionPin[]) => {
    (cloud ? setCloudPins : setLocalPins)(next);
    setPreview(undefined);
  };
  const showActions = cloud ? Boolean(owner) : !legacyPlan && selected?.provider === "openpond";
  const catalog = useAutomationActions(connection, active && showActions, cloud ? owner : null, source, pins);
  const readTools = useMcpTools(active && !cloud, connection, source, steps.check === "mcp" ? steps.checkConnection : "", setError).filter((tool) => tool.readOnly);
  const deliveryTools = useMcpTools(active && !cloud, connection, source, ["email", "slack"].includes(steps.delivery) ? steps.deliveryConnection : "", setError)
    .filter((tool) => tool.messageKinds.some((kind) => kind === steps.delivery));
  const checkReady = readTools.some((tool) => tool.name === steps.checkOperation);
  const deliveryReady = deliveryTools.some((tool) => tool.name === steps.deliveryOperation);
  const needsMessage = steps.delivery === "email" || steps.delivery === "slack";
  const timing = automationTiming(kind, date, time, timeZone, workflow?.recurrence ?? hosted.selected?.source.initialRecurrence ?? undefined);
  const cloudSource = { name: name.trim(), markdown: prompt, initialRecurrence: timing?.recurrence ?? null,
    ...(cloudPins.length ? { options: { actions: cloudPins } } : {}) };
  const saved = hosted.saved(cloudSource);
  const missing = legacyPlan || cloud ? [] : inspectMissing(steps, checkReady, deliveryReady);
  const stale = catalog.stale;
  if (stale) missing.push(catalog.loading ? "Checking attached actions…" : "Remove or reattach unavailable actions.");
  if (cloud && !owner) missing.push("Select Home / All projects in a signed-in workspace to use Cloud.");
  if (!cloud && (!source || (!legacyPlan && !supportsDraft(selected)))) missing.unshift("Choose a local OpenPond or Codex Work conversation");
  if (!name.trim()) missing.push("Name the automation");
  if (!prompt.trim()) missing.push("Describe what Work should write");
  if (prompt.length > 20_000) missing.push("Shorten the instructions to 20,000 characters.");
  if (!timing) missing.push("Choose a valid time zone and a schedule with a future run.");
  if (!cloud && needsMessage && deliveryReady && steps.destination && !AutomationMessageDeliverySchema.safeParse({
    kind: "message", via: steps.delivery, destination: steps.destination, connection: steps.deliveryConnection, operation: steps.deliveryOperation,
  }).success) {
    missing.push(steps.delivery === "email" ? "Enter a valid recipient email address" : "Enter a valid Slack channel ID");
  }
  const localStepsChanged = Boolean(fixture.trim()) || JSON.stringify(steps) !== JSON.stringify(initialSteps(workflow));
  const dirty = mode === "tasks" ? taskDirty : localStepsChanged || JSON.stringify(localPins) !== JSON.stringify(oldPlan?.actions ?? []) ||
    (cloud ? !saved && Boolean(hosted.selected || cloudPins.length || name.trim() || prompt.trim()) :
    name !== (workflow?.name ?? "") || prompt !== (workflow?.prompt ?? initialPrompt ?? "") ||
    source !== (workflow?.sessionId ?? sourceSessionId ?? "") ||
    kind !== (workflow?.recurrence.kind ?? "daily") || date !== (workflow?.recurrence.startDate ?? tomorrow()) ||
    time !== (workflow?.recurrence.localTime ?? "09:00") || timeZone !== (workflow?.recurrence.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone));

  const confirmDiscard = useCallback(() =>
    !taskLocked && busy !== "enable" && busy !== "save" && (!dirty || window.confirm("Discard unsaved changes to this automation?")), [busy, dirty, taskLocked]);
  useImperativeHandle(discardGuard, () => confirmDiscard, [confirmDiscard]);
  useEffect(() => registerDesktopNavigationGuard((destination, changingProject) => {
    if (changingProject) return confirmDiscard();
    const next = desktopRouteFromLocation(new URL(destination, window.location.origin));
    if (next?.kind !== "models" || next.route.projectId === undefined) return true;
    const current = desktopRouteFromLocation(window.location);
    if (current?.kind === "models" && current.route.projectId === next.route.projectId) return true;
    const nextProject = next.route.projectId ? `training:${next.route.projectId}` : null;
    return nextProject === projectKey || confirmDiscard();
  }), [confirmDiscard, projectKey]);
  useEffect(() => {
    if (cloud || !proposalSource || !initialPrompt || source !== proposalSource || !supportsDraft(selected)) return;
    const controller = new AbortController();
    setProposing(true);
    void localAutomationDrafts.propose(connection, { sessionId: source, instruction: initialPrompt }, controller.signal).then((proposal) => {
      if (controller.signal.aborted) return;
      setName(proposal.name);
      setPrompt(proposal.prompt);
      setKind(proposal.repeat);
      setTime(proposal.time);
      setSteps(proposalSteps(proposal));
      setEditing(false);
    }).catch((caught: unknown) => {
      if (!controller.signal.aborted) { setError(caught); setEditing(true); }
    }).finally(() => {
      if (!controller.signal.aborted) { setProposing(false); setProposalSource(undefined); }
    });
    return () => controller.abort();
  }, [cloud, connection, proposalSource, initialPrompt, source, selected]);
  useEffect(() => () => previewRequest.current?.abort(), []);

  function updateSteps(value: Partial<DraftSteps>) {
    setPreview(undefined);
    setSteps((previous) => ({ ...previous, ...value }));
  }

  async function runPreview() {
    const controller = new AbortController();
    previewRequest.current = controller;
    setBusy("preview");
    setError(undefined);
    setPreview(undefined);
    try {
      const sample = fixture.trim() ? JSON.parse(fixture) : undefined;
      const plan = legacyPlan ? { check: sample === undefined ? legacyPlan.check : undefined, condition: legacyPlan.condition } : checkPlan(steps, sample !== undefined);
      const request = LocalAutomationPreviewRequestSchema.parse({ sessionId: source, prompt, ...plan, actions: localPins, fixture: sample });
      setPreview(await localAutomationDrafts.preview(connection, request, controller.signal));
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught);
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  function loadDraft(taskId: string) {
    if (taskId === hosted.selected?.taskId || !confirmDiscard()) return;
    const draft = hosted.drafts.find(item => item.taskId === taskId);
    if (taskId && !draft) return;
    const recurrence = draft?.source.initialRecurrence;
    hosted.select(draft);
    setCloudPins(draftActions(draft?.source));
    setLocalPins([]);
    // Switching to a different prompt must never carry over another draft's delivery destination.
    requestId.current = null;
    setSource("");
    setSteps(initialSteps());
    setFixture("");
    setName(draft?.source.name ?? "");
    setPrompt(draft?.source.markdown ?? "");
    setKind(recurrence?.kind ?? "daily");
    setTime(recurrence?.localTime ?? "09:00");
    setDate(recurrence?.startDate ?? tomorrow());
    setTimeZone(recurrence?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
    setPreview(undefined);
    setEditing(true);
  }

  async function saveDraft() {
    if (busy || proposing || !timing || !owner || missing.length) return;
    setBusy("save");
    setError(undefined);
    try { await hosted.save(cloudSource); }
    catch (caught) { setError(caught); }
    finally { setBusy(null); }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missing.length || busy || proposing || !timing) return;
    setBusy("enable");
    setError(undefined);
    try {
      if (cloud) {
        if (!owner) return;
        const id = await hosted.publish(cloudSource);
        await onHostedCreated(owner.teamId, id);
        return;
      }
      const { recurrence } = timing;
      const executionPlan = legacyPlan ?? { ...publishedPlan(steps), actions: localPins.length ? localPins : undefined };
      if (workflow) {
        await api.updateChatWorkflow(connection, workflow.id, { name, prompt, recurrence, executionPlan });
        await onCreated(workflow.id);
        return;
      }
      requestId.current ??= crypto.randomUUID();
      const { workflow: created } = await api.createChatWorkflow(connection, {
        sessionId: source, name, prompt, recurrence, conversationMode: "new", clientRequestId: requestId.current, executionPlan,
      });
      await onCreated(created.id);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(null);
    }
  }

  const locked = taskLocked || proposing || Boolean(busy);
  const canPreview = !cloud && !stale && supportsDraft(selected) && Boolean(prompt.trim()) && (Boolean(fixture.trim()) ||
    (steps.check !== "file" || Boolean(steps.file.trim())) && (steps.check !== "mcp" || checkReady));
  const cadence = frequencyOptions.find((option) => option.value === kind)?.label;
  const destination = needsMessage ? steps.destination || "Choose a destination" : deliveryOptions.find((option) => option.value === steps.delivery)?.label;
  const header = (
    <div className="scheduled-detail-header"><div className="scheduled-detail-title-row">
      <h2>{workflow ? name || "Edit local automation" : "New automation"}</h2>
    </div></div>
  );
  const form = (
      <form onSubmit={publish}>
        {workflow && header}
        {!workflow ? <DetailSection title="Run on">
          <DropdownSelect label="Run on" floating topLayer disabled={locked}
            value={target} options={[
              { value: "desktop", label: "This computer" },
              { value: "cloud", label: "OpenPond Cloud", disabled: !owner },
            ]}
            onChange={(value) => {
              if (value === "cloud" && !owner) return;
              setTarget(value === "cloud" ? "cloud" : "desktop");
              setPreview(undefined);
              setProposalSource(undefined);
              setEditing(true);
            }} />
          {cloud ? <>
            <p>Results appear in Work in {workspaceName || "the current workspace"}. Cloud runs use published actions. Local files, checks and delivery settings stay on this computer.</p>
            <DropdownSelect label="Cloud draft" floating topLayer searchable disabled={locked || hosted.loading}
              value={hosted.selected?.taskId ?? ""} onChange={loadDraft}
              options={[{ value: "", label: "New prompt" }, ...hosted.drafts.map(draft => ({ value: draft.taskId, label: draft.source.name }))]} />
          </> : <p>Keep Desktop running at the scheduled time.{!owner ? projectKey ? " Choose Home / All projects in the Projects menu to use Cloud." : " Sign in and choose a workspace to use Cloud." : ""}</p>}
          {reuse ? <p>Review the original instruction. Conversation history and attachments are excluded.</p> : null}
        </DetailSection> : null}
        {proposing ? <p role="status">Preparing the draft…</p> : <>
          {!editing ? <DetailSection title="Plan"><dl className="scheduled-detail-fields">
            {!workflow && name ? <DetailField label="Name" value={name} /> : null}
            <DetailField label="Schedule" value={`${cadence ?? kind} at ${time}, ${timeZone}`} />
            <DetailField label="Check" value={cloud ? "Start Work on every run" : steps.file || checkOptions.find((option) => option.value === steps.check)?.label || ""} />
            <DetailField label="Delivery" value={cloud ? "Hosted Work" : destination ?? ""} />
            {pins.length > 0 && <DetailField label="Actions" value={pins.map(pin => pin.actionName).join(", ")} />}
          </dl><pre className="scheduled-prompt">{prompt}</pre></DetailSection> : null}
          {editing ? <fieldset className="scheduled-automation-fields" disabled={locked}>
            <DetailSection title="Work setup">
              {workflow ? <p>{workflow.sessionTitle}</p> : cloud ? null : <DropdownSelect label="Source Work conversation" searchable floating topLayer dialogAutoFocus value={source}
                onChange={(value) => { setSource(value); setLocalPins([]); setPreview(undefined); if (!reuse && initialPrompt && !name && prompt === initialPrompt) setProposalSource(value); }}
                options={[{ value: "", label: "Choose a Work conversation" }, ...eligibleSessions.filter(supportsDraft).map((session) => ({
                  value: session.id, label: `${session.title} (${session.modelRef?.modelId ?? session.provider})`,
                }))]} />}
              <label className="scheduled-field"><span>Name</span><input value={name} maxLength={180} onChange={(event) => setName(event.target.value)} /></label>
              <label className="scheduled-field"><span>Work prompt</span><textarea maxLength={20_000} value={prompt} onChange={(event) => { setPrompt(event.target.value); setPreview(undefined); }} /></label>
              {(showActions || pins.length > 0) && <AutomationActionPicker catalog={catalog} change={changePins} disabled={locked} />}
            </DetailSection>
            <DetailSection title="Schedule">
              <DropdownSelect label="Repeat" options={frequencyOptions} value={kind} onChange={setKind} floating topLayer />
              <div className="scheduled-field-grid">
                <label className="scheduled-field"><span>Start date</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
                <label className="scheduled-field"><span>Time</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
                <label className="scheduled-field scheduled-field-wide"><span>Timezone</span><input value={timeZone} onChange={(event) => setTimeZone(event.target.value)} /></label>
              </div>
            </DetailSection>
            {cloud ? null : legacyPlan ? <DetailSection title="Steps"><p>This automation uses its previously saved steps.</p></DetailSection> : (
              <AutomationDraftSteps steps={steps} update={updateSteps} connections={connections} readTools={readTools} deliveryTools={deliveryTools} />
            )}
          </fieldset> : null}
          {timing ? <dl className="scheduled-detail-fields"><DetailField label="Next run" value={timing.next} /></dl> : null}
          {missing.length ? <DetailSection title="Needs setup"><ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul>
            {!cloud && !connections.length && (steps.check === "mcp" || needsMessage) ? <p>Configure an MCP connection in your local Codex settings.</p> : null}
          </DetailSection> : null}
          {!cloud ? <DetailSection title={preview?.sample ? "Sample preview" : "Preview"}>
            <details><summary>Use sample evidence</summary><label className="scheduled-field"><span>Sample data (JSON)</span>
              <textarea spellCheck={false} maxLength={65_536} disabled={locked} value={fixture} onChange={(event) => { setFixture(event.target.value); setPreview(undefined); }} />
            </label></details>
            {busy === "preview" ? <p role="status">Running preview…</p> : null}
            {preview?.outcome === "skipped" ? <p role="status">The check did not match. This run would skip Work.</p> : null}
            {preview?.output ? <>
              <dl className="scheduled-detail-fields"><DetailField label="Would deliver to" value={legacyPlan ? "Saved destination" : destination ?? ""} />
                {steps.delivery === "email" ? <DetailField label="Subject" value={steps.subject.trim() || "Automation report"} /> : null}
              </dl><pre className="scheduled-prompt">{preview.output}</pre>
            </> : null}
          </DetailSection> : saved ? <p role="status">Draft saved in this workspace. The schedule starts when enabled.</p> : null}
          <div className="scheduled-detail-actions">
            {!workflow ? <button disabled={locked} onClick={panel.onClose} type="button">Cancel</button> : null}
            <button disabled={locked} onClick={() => setEditing(!editing)} type="button">{editing ? "Review draft" : "Edit"}</button>
            {cloud ? <button type="button" disabled={locked || saved || missing.length > 0} onClick={() => void saveDraft()}>
              {busy === "save" ? "Saving…" : "Save draft"}
            </button> : <button disabled={!canPreview || locked} onClick={() => void runPreview()} type="button">Run preview</button>}
            <button disabled={missing.length > 0 || locked} type="submit">{workflow ? "Save automation" : "Enable automation"}</button>
          </div>
        </>}
      </form>
  );
  return workflow ? (
    <ScheduleDetailPanel {...panel} kind="workflow" label="Edit local automation">{form}</ScheduleDetailPanel>
  ) : visible ? (
    <CreationDialog ariaLabel="New automation" className="scheduled-automation-creation" dismissDisabled={locked} onClose={panel.onClose}>
      <button type="button" className="git-dialog-close" aria-label="Close new automation" disabled={locked} onClick={panel.onClose}><X size={16} /></button>
      {header}
      {!projectKey && !initialPrompt && (tasks || mode === "tasks") && (
        <WorkspaceTabs<Mode>
          className="tt-segment"
          label="Automation type"
          value={mode}
          tabs={[{ value: "schedule", label: "Schedule" }, { value: "tasks", label: "Tasks" }]}
          onSelect={(next) => {
            if (next !== mode && !locked && confirmDiscard()) setMode(next);
          }}
        />
      )}
      {mode === "schedule" ? form : tasks?.board ? (
        <TaskAutomationEditor
          key={JSON.stringify([tasks.board.teamId, tasks.board.userId])}
          actions={{ ...tasks, board: tasks.board }}
          locked={locked}
          confirmDiscard={confirmDiscard}
          onDirtyChange={setTaskDirty}
          onBusyChange={setTaskBusy}
          onSaved={onTaskSaved}
        />
      ) : (
        <div className="tt-panel">
          {tasks?.pending ? <p role="status">Loading tasks…</p> : tasks ?
            <button type="button" onClick={tasks.refresh}>Retry loading tasks</button> :
            <p>Sign in to a workspace to use task automations.</p>}
        </div>
      )}
    </CreationDialog>
  ) : null;
}
