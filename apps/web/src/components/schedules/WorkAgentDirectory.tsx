import { AgentConversation } from "./AgentConversation";
import { useState, useRef, type Ref } from "react";
import { useAppToast } from "../../app/AppToastContext";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { Settings, CirclePlus, Play, Pencil, ExternalLink } from "../icons";
import { openExternalUrl } from "./hosted-conversation";
import { DropdownSelect } from "../DropdownSelect";
import { DetailSection, ScheduleRunRow } from "./ScheduledWorkDetailParts";
import { HostedPromptRevision } from "./HostedPromptRevision";
import { describeRead } from "./AgentConnections";
import { formatScheduledRunAt } from "./scheduledWorkFormatting";
import { WorkAgentBuilder, AgentFilePicker, type SetupSection, type FilePin } from "./WorkAgentBuilder";
import { AgentSuggestions } from "./AgentSuggestions";
import { AgentSharing } from "./AgentSharing";
import { type DesktopHostedSavedWorkResponse } from "@openpond/contracts";
import { agentRequest, textOnlyDirectory, type AgentContext, type Directory, type WorkAgent } from "./work-agent-directory";
import "./work-agents.css";

type Props = {
  context: AgentContext; directory: Directory; select(key: string): void; refresh(): Promise<void>;
};
function chatAllowed(directory: Directory, agent?: WorkAgent) {
  return agent?.canChat ?? (!agent?.textOnly && !directory.authoringOnly && directory.canRun);
}

function Avatar({ role }: { role?: string }) {
  return <img width={30} height={30} src={"/agents/" + (role ?? "researcher") + ".svg"} alt="" />;
}
export function WorkAgentDirectory({ context, directory, select, refresh }: Props) {
  const tasks = useTeamTasks();
  const toast = useAppToast();
  const [busy, saving] = useState(false);
  const textOnly = textOnlyDirectory(directory);
  const limited = directory.authoringOnly || textOnly;
  const canCreate = directory.canCreateAgent !== false;
  const starters = textOnly || !canCreate ? [] : directory.templates.filter(r => r.starter);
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
      {directory.canRun && !limited && <button className="training-button secondary" type="button"
        disabled={busy} onClick={() => void change("agents/chief/inbox", {})}>Ask Chief</button>}
      {canCreate && !limited && <DropdownSelect label="Default agents" value="" floating topLayer disabled={busy}
        options={[{ value: "", label: "Defaults" }, { value: "show", label: "Show all defaults" },
          { value: "hide", label: "Hide defaults" }, ...starters.map(item => ({
            label: (hidden.has(item.id) ? "Show " : "Hide ") + item.name, value: item.id,
          }))]} onChange={value => {
          if (!value) return;
          if (hidden.has(value)) hidden.delete(value); else hidden.add(value);
          void change("agents/visibility", { hiddenRoles: value === "show" ? [] :
            value === "hide" ? starters.map(item => item.id) : [...hidden] });
        }} />}
      {canCreate && <button type="button" aria-label="New Work agent" className="scheduled-icon-button"
        onClick={() => select("work-agent:new")}><CirclePlus size={16} /></button>}
    </header>
    <div className="work-agent-list">
      {starters.filter(role => !hidden.has(role.id) && !agents.some(a => a.access === "creator" && a.templateId === role.id))
        .map(role => <button key={role.id} type="button" disabled={busy}
          onClick={() => select("work-agent:role:" + role.id)}>
          <Avatar role={role.id} /><span>{role.name}<small>{role.actions[0]}</small></span>
        </button>)}
      {agents.map(a => <button key={a.id} type="button" onClick={() => select("work-agent:task:" + a.id)}>
        <Avatar role={a.templateId} /><span>{a.name}<small>{a.agentEnabled === false ? "Off" : !directory.canRun && !chatAllowed(directory, a) && a.access === "creator" ? (a.inbox ? "Chat paused" : "Saved as draft") : a.inbox?.unread ? a.inbox.unread + " new" : a.access === "agent" ? "Shared by " + names(a.ownerUserId)
          : a.textOnly ? "Private chat" : a.latest?.status ?? a.templateAction ?? "No runs yet"}</small></span></button>)}
      {!textOnly && (directory.agentContactSharing ?? !directory.authoringOnly) && directory.sharedAgents.map(a => <button key={a.id} type="button" disabled={busy}
        onClick={() => void change("agents/" + a.id + "/use", {})}>
        <Avatar role={a.templateId} /><span>{a.name}<small>Use v{a.version} from {names(a.ownerUserId)}</small></span>
      </button>)}
    </div>
    {!canCreate ? <p>Agent creation is unavailable in this workspace.</p>
      : textOnly ? <p>Private agents use text only. You can edit their names and instructions in Settings.</p>
      : directory.authoringOnly ? <p>You can save private agents{directory.agentContactSharing ? " and share eligible versions" : ""} here. Tasks and schedules are unavailable in this workspace.</p>
      : <AgentSuggestions key={JSON.stringify(context.owner)} context={context} directory={directory} refresh={refresh} />}
  </section>;
}

function AddSchedule({ agent, context, refresh, close }: { agent: WorkAgent; context: AgentContext; refresh(): Promise<void>; close(): void }) {
  const [importing, setImporting] = useState(false);
  const [files, setFiles] = useState<FilePin[]>([]);
  const [time, setTime] = useState("09:00");
  const [actionId, setActionId] = useState(agent.actionCatalog?.find(a => a.label === agent.templateAction)?.id ?? agent.actionCatalog?.[0]?.id);
  const [day, setDay] = useState("daily");
  const [busy, saving] = useState(false);
  const request = useRef(crypto.randomUUID());
  const toast = useAppToast();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const label = Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts().find(p => p.type === "timeZoneName")?.value;
  const reads = agent.setup?.reads?.filter(r=>actionId && r.actionIds.includes(actionId)) ?? [];
  async function schedule() {
    saving(true);
    try {
      await agentRequest(context, "activity/" + agent.id, {
        action: "schedule", expectedAgentDefinitionId: agent.definitionId, actionId, readDigest:agent.actionCatalog?.find(a=>a.id===actionId)?.readDigest, timeZone: zone, localTime: time, trackTask: true,
        maxModelMicroUsd: agent.maxModelMicroUsd,
        files: files.map(({ id, version }) => ({ id, version })),
        cadence: day === "daily" ? "daily" : "weekly", weekdays: day === "daily" ? undefined : [day],
      }, request.current);
      await refresh();
      request.current = crypto.randomUUID();
      setFiles([]);
      toast?.("Schedule added.", "success");
      close();
    } catch (e) { toast?.(e instanceof Error ? e.message : "Unable to schedule.", "error"); }
    finally { saving(false); }
  }
  return <DetailSection title="New schedule">
    <div className="work-agent-form">
    {agent.actionCatalog && agent.actionCatalog.length > 1 && <DropdownSelect label="Action" floating topLayer
      value={actionId ?? ""} disabled={busy} options={agent.actionCatalog.map(a => ({value: a.id, label: a.label}))}
      onChange={value => { setActionId(value); request.current = crypto.randomUUID(); }} />}
    <DropdownSelect label="Repeat" floating topLayer value={day} disabled={busy}
      options={["Daily", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(value =>
        ({ value: value.toLowerCase(), label: value }))} onChange={value => { setDay(value); request.current = crypto.randomUUID(); }} />
    <label className="scheduled-field"><span>Time ({label})</span><input type="time" disabled={busy} value={time}
      onChange={e => { setTime(e.target.value); request.current = crypto.randomUUID(); }} /></label>
    <fieldset disabled={busy} className="work-agent-form"><AgentFilePicker onPending={setImporting} context={context} files={files} change={next => {
      request.current = crypto.randomUUID(); setFiles(next);
    }} /></fieldset>
    {reads.map(r=><small key={r.id}>{describeRead(r)}{r.unavailable && " (reconnect)"}</small>)}
    {agent.setup?.tool && <small>{describeRead(agent.setup.tool)}</small>}
    {agent.setup?.files.map(f => <small key={f.id}>Agent file {f.name} v{f.version}</small>)}
    <p>{agent.name} v{agent.version} creates one private task per run using workspace credits. {agent.modelLimitLabel} {files.length > 0 && "These additional versions apply to this schedule only."}</p>
    <button className="training-button secondary" disabled={busy || importing || reads.some(r=>!r.unattended || r.unavailable) || !time || agent.setup?.files.some(f => f.unavailable)} type="button" onClick={() => void schedule()}>Approve schedule</button>
    </div>
  </DetailSection>;
}

export function WorkAgentDetail({ context, directory, select, refresh, selection, runs, open, createAction, leaveDetail, discardGuard }: Props & {
  selection: string; runs: DesktopHostedSavedWorkResponse["runs"]; open(id: string): void;
  createAction(): void; leaveDetail(next: () => void): void; discardGuard: Ref<() => boolean>;
}) {
  type Panel = "overview" | "settings" | "chat" | "run" | "schedule" | "edit";
  const agent = directory.tasks.find(a => a.definitionId === selection || "task:" + a.id === selection);
  const canChat = chatAllowed(directory, agent);
  const hasInbox = agent?.runTarget === "cloud" && !!agent.inbox;
  const [panel, show] = useState<Panel>(hasInbox || (canChat && agent?.agentEnabled !== false && agent?.runTarget === "cloud") ? "chat" : "overview");
  const [focus, setFocus] = useState<SetupSection>();
  const [actionId, choose] = useState<string>();
  const tasks = useTeamTasks();
  const toast = useAppToast();
  const [updating, setUpdating] = useState(false);
  async function toggle(item: WorkAgent) {
    setUpdating(true);
    try {
      await agentRequest(context, "activity/" + item.id, {action: "setAgentEnabled", enabled: !item.agentEnabled});
      if (panel === "run" || panel === "schedule" || panel === "chat") show("overview");
      await refresh();
    } catch (error) { toast?.(error instanceof Error ? error.message : "Could not change agent status.", "error"); }
    finally { setUpdating(false); }
  }
  const prior = runs.filter(r => r.teamId === context.owner.teamId &&
    agent && (r.definitionId === agent.definitionId || r.taskId === agent.id));
  const runKey = (id: string) => "hosted-run:" + JSON.stringify([context.owner.teamId, id]);
  async function done(id: string, runId?: string) {
    await refresh();
    show("chat");
    if (runId) toast?.("Private task started. Follow its progress in Activity.", "success");
    select(runId ? runKey(runId) : "work-agent:" + id);
  }
  const props = { context, directory, done, createAction };
  if (selection === "new" || selection.startsWith("role:")) return <DetailSection title="New agent">
    {directory.canCreateAgent === false
      ? <p>Agent creation is unavailable in this workspace.</p>
      : <WorkAgentBuilder key={selection} {...props} initial={directory.templates.find(role => "role:" + role.id === selection)} />}
  </DetailSection>;
  if (!agent) return <p>This agent is no longer available.</p>;
  const owner = agent.access === "creator";
  const enabled = agent.agentEnabled !== false && !updating && agent.runTarget === "cloud";
  const available = enabled && canChat;
  // Reading a paused inbox must not create or reactivate a contact.
  const chat = available || hasInbox
    ? <AgentConversation key={agent.definitionId} agent={agent} context={context} open={open}
        readOnly={!available} refresh={refresh} />
    : null;
  const canEditPrivate = owner && directory.canCreateAgent !== false;
  if (agent.textOnly) return <DetailSection title={agent.name}>
    <div className="scheduled-detail-actions">
      <small>OpenPond Cloud / Private / Version {agent.version}</small>
      {canEditPrivate && panel !== "edit" && <button type="button" className="agent-inline-action"
        onClick={() => show("edit")}><Settings size={14} />Agent settings</button>}
    </div>
    {canEditPrivate && panel === "edit"
      ? <WorkAgentBuilder {...props} editing={agent} cancelEdit={() => show("chat")} />
      : chat ?? (owner && enabled ? <>
        <p className="work-agent-prompt">Saved as draft. Chat is paused.
          {canEditPrivate && " You can edit instructions in Agent settings."}</p>
        <button type="button" className="agent-inline-action"
          onClick={() => void openExternalUrl("https://openpond.ai/support", null)
            .catch(() => toast?.("Could not open OpenPond Support.", "error"))}>
          <ExternalLink size={14} />Ask OpenPond Support about hosted chat access
        </button>
      </> : <p>Saved as draft. Chat is paused.</p>)}
  </DetailSection>;
  if (directory.authoringOnly) return <>
    <DetailSection title={agent.name}>
      <small>{agent.runTarget === "device" ? "Computer" : "OpenPond Cloud"}</small>
      {chat ?? <p>{agent.agentEnabled === false ? "Off. Chat is paused." :
          "Saved as draft. Enable hosted agent runs in this workspace to chat or schedule work."}</p>}
      <details>
        <summary>Agent settings</summary>
        <p>{owner ? "Your agent" : "Shared agent"}, version {agent.version}</p>
        {owner && <p className="work-agent-prompt">{agent.prompt}</p>}
      </details>
    </DetailSection>
    {owner && directory.agentContactSharing && <AgentSharing key={agent.definitionId} context={context} agent={agent} />}
  </>;
  const missing = agent.setup?.files.some(f => f.unavailable);
  const canRun = enabled && directory.canRun && agent.canRunNow && !missing;
  const openPanel = (next: Panel, action?: string, focus?: SetupSection) => {
    if (panel === "settings" && discardGuard && typeof discardGuard !== "function" &&
        discardGuard.current?.() === false) return;
    setFocus(focus);
    choose(action);
    show(next === panel && !action ? "overview" : next);
  };
  return <>
    <div className="scheduled-detail-header agent-identity">
      <div className="scheduled-detail-title-row"><Avatar role={agent.templateId} /><h2>{agent.name}</h2></div>
      {owner && agent.agentEnabled !== undefined && <label className="agent-switch"><input type="checkbox" role="switch"
        aria-label={"Enable " + agent.name} checked={agent.agentEnabled} onChange={() => void toggle(agent)} disabled={updating} />
        {agent.agentEnabled ? "On" : "Off"}</label>}
      <button type="button" className="scheduled-icon-button" aria-label="Agent settings" title="Agent settings" aria-pressed={panel === "settings"}
        onClick={() => openPanel("settings")}><Settings size={16} /></button>
    </div>
    <small>{agent.runTarget === "device" ? "Computer" : "OpenPond Cloud"}</small>
    {!canChat && !directory.canRun && agent.agentEnabled !== false && <p>Saved as draft. Enable hosted agent runs and workspace billing to chat.</p>}
    <div className="scheduled-detail-actions agent-controls">
      {panel !== "overview" && <button type="button" className="training-button secondary" onClick={() => openPanel("overview")}>Details</button>}
      <button type="button" className="training-button secondary" aria-pressed={panel === "chat"} disabled={!chat}
        onClick={() => openPanel("chat")}>{available ? "Chat" : "View conversation"}</button>
      <button type="button" className="training-button secondary" aria-pressed={panel === "run"} disabled={!canRun}
        onClick={() => openPanel("run")}><Play size={14} />Review task</button>
      <button type="button" className="training-button secondary" aria-pressed={panel === "schedule"} disabled={!canRun}
        onClick={() => openPanel("schedule")}>Schedule</button>
    </div>
    {agent.agentEnabled === false && <p>Off. New tasks and schedules are paused.</p>}
    {missing && <p>Update unavailable files in Access before running.</p>}
    {panel === "settings" && <>
      {owner && agent.setup && <button type="button" className="agent-inline-action" onClick={() => openPanel("edit")}><Pencil size={14} />Edit agent</button>}
      {owner && agent.templateId === "chief" && tasks && <button type="button" className="training-button secondary"
        onClick={() => leaveDetail(() => tasks.open({ kind: "chief" }))}>Daily briefing settings</button>}
      {owner && <DetailSection title={"Prompt revisions / v" + agent.version}>
        <HostedPromptRevision connection={context.connection} owner={context.owner}
          row={{ definition: { taskId: agent.id, version: agent.version } }} openChat={open}
          published={id => select("work-agent:" + id)} discardGuard={discardGuard} refresh={refresh} />
      </DetailSection>}
      {owner && directory.agentContactSharing && <AgentSharing key={agent.definitionId} context={context} agent={agent} />}
      {!owner && <p>Your tasks and conversation are private. The creator manages this agent.</p>}
    </>}
    {panel === "edit" && owner && agent.setup && <WorkAgentBuilder key={agent.definitionId} {...props} editing={agent} focus={focus} cancelEdit={() => show("settings")} />}
    {panel === "chat" && chat}
    {panel === "run" && canRun && <WorkAgentBuilder key={actionId} {...props} agent={agent} actionId={actionId} />}
    {panel === "schedule" && canRun && <AddSchedule context={context} agent={agent} refresh={refresh} close={() => show("overview")} />}
    {panel === "overview" && <>
      {owner && <DetailSection title="Prompt">
        <p className="work-agent-prompt">{agent.prompt}</p>
        {agent.setup && <button className="agent-inline-action" type="button" onClick={() => openPanel("edit")}><Pencil size={14} />Edit agent</button>}
      </DetailSection>}
      <DetailSection title="Actions">
        {agent.actionCatalog?.map(action => <button key={action.id} className="agent-action-row" type="button"
          disabled={!canRun} onClick={() => openPanel("run", action.id)}>
          <span>{action.label}<small>{action.description}</small></span><Play size={14} /></button>)}
        {agent.actions.map(action => <div key={action} className="agent-action-row">{action}<small>Approved tool</small></div>)}
        {owner && agent.setup && <button type="button" className="agent-inline-action" onClick={() => openPanel("edit", undefined, "actions")}><CirclePlus size={14} />Add action</button>}
      </DetailSection>
      {owner && agent.setup && <DetailSection title="Access">
        <button type="button" className="agent-action-row" onClick={() => openPanel("edit", undefined, "apps")}>Connections<small>{agent.setup.reads?.length || agent.setup.tool?.capability || "Connect"}</small></button>
        {agent.setup.reads?.map(r=><small key={r.id}>{describeRead(r)}{r.unavailable && " (reconnect)"}</small>)}
        {agent.setup.github && <p>GitHub pull request #{agent.setup.github.pull}</p>}
        <button type="button" className="agent-action-row" onClick={() => openPanel("edit", undefined, "files")}>Files &amp; briefs<small>{agent.setup.files.length || "Add"}</small></button>
        {agent.setup.files.map(f => <small key={f.id}>{f.name} v{f.version}{f.unavailable && " (select again)"}</small>)}
      </DetailSection>}
      <DetailSection title="Schedules">
        {agent.schedules.map(item => <div key={item.id}><button className="agent-inline-action" type="button"
          onClick={() => select("hosted:" + JSON.stringify([context.owner.teamId, item.id]))}>
          {item.definitionVersion && "v" + item.definitionVersion + " / "}
          {item.actionId && (agent.actionCatalog?.find(a => a.id === item.actionId)?.label ?? item.actionId) + " / "}
          {!item.enabled ? "Paused" : agent.agentEnabled === false ? "Agent off" : formatScheduledRunAt(item.nextRunAt, item.timeZone)}</button>
          {item.approvedSources?.length ? <details><summary>Review access{item.reviewAccess && " / Changes detected"}</summary>
            {item.approvedSources.map(source=><p key={source}>{source}</p>)}
            {item.reviewAccess && <small>This schedule keeps its approved sources. Removed access stops the run. Pause it before approving a replacement.</small>}
          </details> : null}</div>)}
        {!agent.schedules.length && <p>No schedules yet</p>}
      </DetailSection>
      <DetailSection title="Latest run">
        {agent.latest ? <>
          <button type="button" className="agent-inline-action" onClick={() => select(runKey(agent.latest!.runId))}>
            {agent.latest.status} / {formatScheduledRunAt(agent.latest.createdAt, null)}</button>
          <p>{agent.latest.resultPreview}</p></> : <p>No runs yet</p>}
      </DetailSection>
      {!!prior.length && <DetailSection title="Runs">{prior.map(run =>
        <ScheduleRunRow key={run.id} run={run} onOpen={() => select(runKey(run.id))} />)}</DetailSection>}
    </>}
  </>;
}
