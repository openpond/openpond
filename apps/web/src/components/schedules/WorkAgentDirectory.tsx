import { AgentConversation } from "./AgentConversation";
import { useState, useRef, type Ref } from "react";
import { useAppToast } from "../../app/AppToastContext";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { Settings, CirclePlus } from "../icons";
import { DropdownSelect } from "../DropdownSelect";
import { DetailSection, ScheduleRunRow } from "./ScheduledWorkDetailParts";
import { HostedPromptRevision } from "./HostedPromptRevision";
import { formatScheduledRunAt } from "./scheduledWorkFormatting";
import { WorkAgentBuilder, AgentFilePicker, type FilePin } from "./WorkAgentBuilder";
import { AgentSuggestions } from "./AgentSuggestions";
import { AgentSharing } from "./AgentSharing";
import { type DesktopHostedSavedWorkResponse } from "@openpond/contracts";
import { agentRequest, type AgentContext, type Directory, type WorkAgent } from "./work-agent-directory";
import "./work-agents.css";

type Props = {
  context: AgentContext; directory: Directory; select(key: string): void; refresh(): Promise<void>;
};
function Avatar({ role }: { role?: string }) {
  return <img width={30} height={30} src={"./agents/" + (role ?? "researcher") + ".svg"} alt="" />;
}
export function WorkAgentDirectory({ context, directory, select, refresh }: Props) {
  const tasks = useTeamTasks();
  const toast = useAppToast();
  const [busy, saving] = useState(false);
  const starters = directory.templates.filter(r => r.starter);
  const rank = (a: WorkAgent) => {
    const index = starters.findIndex(role => a.access === "creator" && role.id === a.templateId);
    return index < 0 ? starters.length : index;
  };
  const agents = directory.tasks.filter(a => a.access === "creator" || a.access === "agent")
    .sort((a, b) => rank(a) - rank(b));
  const hidden = new Set(directory.hiddenRoles);
  async function change(path: string, body: object) {
    if (busy) return;
    saving(true);
    try {
      const result = await agentRequest<{ id?: string; definitionId?: string }>(context, path, body);
      await refresh();
      if (result.definitionId ?? result.id) select("work-agent:" + (result.definitionId ?? result.id));
    } catch (e) { toast?.(e instanceof Error ? e.message : "Unable to update agents.", "error"); }
    finally { saving(false); }
  }
  const names = (id: string) => tasks?.board?.teamId === context.owner.teamId ? tasks.name(id) : "Teammate";
  return <section className="work-agent-directory" aria-label="Work agents">
    <header><strong>My agents</strong>
      <DropdownSelect label="Default agents" value="" floating topLayer disabled={busy}
        options={[{ value: "", label: "Defaults" }, { value: "show", label: "Show all defaults" },
          { value: "hide", label: "Hide defaults" }, ...starters.map(item => ({
            label: (hidden.has(item.id) ? "Show " : "Hide ") + item.name, value: item.id,
          }))]} onChange={value => {
          if (!value) return;
          if (hidden.has(value)) hidden.delete(value); else hidden.add(value);
          void change("agents/visibility", { hiddenRoles: value === "show" ? [] :
            value === "hide" ? starters.map(item => item.id) : [...hidden] });
        }} />
      <button type="button" aria-label="New Work agent" className="scheduled-icon-button"
        onClick={() => select("work-agent:new")}><CirclePlus size={16} /></button>
    </header>
    <div className="work-agent-list">
      {starters.filter(role => !hidden.has(role.id) && !agents.some(a => a.access === "creator" && a.templateId === role.id))
        .map(role => <button key={role.id} type="button" disabled={busy}
          onClick={() => role.id === "chief" && tasks?.board?.teamId === context.owner.teamId && tasks.board.chief.enabled
            ? void change("agents/chief/inbox", {}) : select("work-agent:role:" + role.id)}>
          <Avatar role={role.id} /><span>{role.name}<small>{role.actions[0]}</small></span>
        </button>)}
      {agents.map(a => <button key={a.id} type="button" onClick={() => select("work-agent:" + a.definitionId)}>
        <Avatar role={a.templateId} /><span>{a.name}<small>{a.agentEnabled === false ? "Off" : a.inbox?.unread ? a.inbox.unread + " new" : a.access === "agent" ? "Shared by " + names(a.ownerUserId)
          : a.latest?.status ?? a.templateAction ?? "No runs yet"}</small></span></button>)}
      {directory.sharedAgents.map(a => <button key={a.id} type="button" disabled={busy}
        onClick={() => void change("agents/" + a.id + "/use", {})}>
        <Avatar role={a.templateId} /><span>{a.name}<small>Use v{a.version} from {names(a.ownerUserId)}</small></span>
      </button>)}
    </div>
    <AgentSuggestions key={JSON.stringify(context.owner)} context={context} directory={directory} refresh={refresh} />
  </section>;
}

function AddSchedule({ agent, context, refresh }: { agent: WorkAgent; context: AgentContext; refresh(): Promise<void> }) {
  const [files, setFiles] = useState<FilePin[]>([]);
  const [time, setTime] = useState("09:00");
  const [actionId, setActionId] = useState(agent.actionCatalog?.find(a => a.label === agent.templateAction)?.id ?? agent.actionCatalog?.[0]?.id);
  const [day, setDay] = useState("daily");
  const [busy, saving] = useState(false);
  const request = useRef(crypto.randomUUID());
  const toast = useAppToast();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const label = Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts().find(p => p.type === "timeZoneName")?.value;
  async function schedule() {
    saving(true);
    try {
      await agentRequest(context, "activity/" + agent.id, {
        action: "schedule", expectedAgentDefinitionId: agent.definitionId, actionId, timeZone: zone, localTime: time, trackTask: true,
        maxModelMicroUsd: agent.maxModelMicroUsd,
        files: files.map(({ id, version }) => ({ id, version })),
        cadence: day === "daily" ? "daily" : "weekly", weekdays: day === "daily" ? undefined : [day],
      }, request.current);
      await refresh();
      request.current = crypto.randomUUID();
      setFiles([]);
      toast?.("Schedule added.", "success");
    } catch (e) { toast?.(e instanceof Error ? e.message : "Unable to schedule.", "error"); }
    finally { saving(false); }
  }
  return <details><summary>Add schedule</summary>
    {agent.actionCatalog && agent.actionCatalog.length > 1 && <DropdownSelect label="Action" floating topLayer
      value={actionId ?? ""} disabled={busy} options={agent.actionCatalog.map(a => ({value: a.id, label: a.label}))}
      onChange={value => { setActionId(value); request.current = crypto.randomUUID(); }} />}
    <DropdownSelect label="Repeat" floating topLayer value={day} disabled={busy}
      options={["Daily", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(value =>
        ({ value: value.toLowerCase(), label: value }))} onChange={value => { setDay(value); request.current = crypto.randomUUID(); }} />
    <label className="scheduled-field"><span>Time ({label})</span><input type="time" disabled={busy} value={time}
      onChange={e => { setTime(e.target.value); request.current = crypto.randomUUID(); }} /></label>
    <fieldset disabled={busy} className="work-agent-form"><AgentFilePicker context={context} files={files} change={next => {
      request.current = crypto.randomUUID(); setFiles(next);
    }} /></fieldset>
    <p>{agent.name} v{agent.version} creates one private task per run using workspace credits. {agent.modelLimitLabel} {files.length > 0 && "Only these file versions can be used. If access changes, the run stops."}</p>
    <button className="training-button secondary" disabled={busy || !time} type="button" onClick={() => void schedule()}>Schedule</button>
  </details>;
}

export function WorkAgentDetail({ context, directory, select, refresh, selection, runs, open, createAction, discardGuard }: Props & {
  selection: string; runs: DesktopHostedSavedWorkResponse["runs"]; open(id: string): void;
  createAction(): void; discardGuard: Ref<() => boolean>;
}) {
  const [settings, show] = useState(false);
  const tasks = useTeamTasks();
  const toast = useAppToast();
  const [updating, setUpdating] = useState(false);
  async function toggle(item: WorkAgent) {
    setUpdating(true);
    try {
      await agentRequest(context, "activity/" + item.id, {action: "setAgentEnabled", enabled: !item.agentEnabled});
      await refresh();
    } catch (error) { toast?.(error instanceof Error ? error.message : "Could not change agent status.", "error"); }
    finally { setUpdating(false); }
  }
  const agent = directory.tasks.find(a => a.definitionId === selection);
  const prior = runs.filter(r => r.teamId === context.owner.teamId &&
    (r.definitionId === selection || (agent && r.taskId === agent.id)));
  async function done(id: string, conversation?: string) {
    await refresh();
    select("work-agent:" + id);
    if (conversation) open(conversation);
  }
  const props = { context, directory, done, createAction };
  if (selection === "new" || selection.startsWith("role:")) return <DetailSection title="New agent">
    <WorkAgentBuilder key={selection} {...props} initial={directory.templates.find(role => "role:" + role.id === selection)} />
  </DetailSection>;
  if (!agent) return <p>This agent is no longer available.</p>;
  return <>
    <div className="scheduled-detail-header">
      <div className="scheduled-detail-title-row"><Avatar role={agent.templateId} /><h2>{agent.name}</h2></div>
      {agent.access === "creator" && agent.agentEnabled !== undefined && <label><input type="checkbox" role="switch"
        checked={agent.agentEnabled} onChange={() => void toggle(agent)} disabled={updating} /> On</label>}
      <button type="button" className="scheduled-icon-button" aria-label="Agent settings" aria-pressed={settings}
        onClick={() => show(!settings)}><Settings size={16} /></button>
    </div>
    {settings ? <>
      {agent.templateId === "chief" && tasks && <button type="button" className="training-button secondary"
        onClick={() => tasks.open({kind:"chief"})}>Daily briefing settings</button>}
      <DetailSection title={"Instructions / v" + agent.version}>
        <p className="work-agent-prompt">{agent.prompt}</p>
        {agent.actions.map(action => <code key={action}>{action}</code>)}
        {agent.access === "creator" && <HostedPromptRevision connection={context.connection} owner={context.owner}
          row={{ definition: { taskId: agent.id, version: agent.version } }} openChat={open}
          published={id => select("work-agent:" + id)} discardGuard={discardGuard} refresh={refresh} />}
      </DetailSection>
      {agent.access === "creator" && <AgentSharing context={context} agent={agent} />}
    </> : <AgentConversation key={JSON.stringify([context.owner, agent.definitionId])}
      agent={agent} context={context} open={open} refresh={refresh} />}
    {settings && <>
      <DetailSection title="Latest run">
        {agent.latest ? <><button type="button" className="scheduled-open-chat" onClick={() => open(agent.latest!.conversationId)}>
          {agent.latest.status} / {formatScheduledRunAt(agent.latest.createdAt, null)}</button>
          <p>{agent.latest.resultPreview}</p></> : <p>{agent.templateAction ?? "No runs yet"}</p>}
      </DetailSection>
      {agent.canRunNow && <WorkAgentBuilder {...props} agent={agent} />}
      <DetailSection title="Schedules">
        {agent.schedules.map(item => <button key={item.id} className="scheduled-open-chat" type="button"
          onClick={() => select("hosted:" + JSON.stringify([context.owner.teamId, item.id]))}>
          {item.definitionVersion && "v" + item.definitionVersion + " / "}
          {item.actionId && (agent.actionCatalog?.find(a => a.id === item.actionId)?.label ?? item.actionId) + " / "}
          {!item.enabled ? "Paused" : agent.agentEnabled === false ? "Agent off" : formatScheduledRunAt(item.nextRunAt, item.timeZone)}</button>)}
        {agent.canRunNow && <AddSchedule key={agent.definitionId} context={context} agent={agent} refresh={refresh} />}
      </DetailSection>
      <DetailSection title="Runs">{prior.map(run =>
        <ScheduleRunRow key={run.id} run={run} onOpen={() => open(run.conversationId)} />)}</DetailSection>
    </>}
  </>;
}
