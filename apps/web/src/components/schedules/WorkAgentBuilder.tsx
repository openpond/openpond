import { AgentNameForm } from "./AgentNameForm";
import { AgentConnections, ResourcePicker, asSource, describeRead, validSources, wireRead, useServiceDirectory } from "./AgentConnections";
import type { AgentRead } from "./work-agent-directory";
import { useWorkDraft } from "../../lib/work-draft";
import { useEffect, useState, useRef } from "react";
import type { AutomationActionPin } from "@openpond/contracts";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { ConfirmDialog, useConfirmDialog } from "../common/ConfirmDialog";
import { useTaskLibrary } from "../team-chat/TaskFiles";
import { AgentFileImport } from "./AgentFileImport";
import { AutomationActionPicker, useAutomationActions } from "./AutomationActionPicker";
import { DetailSection } from "./ScheduledWorkDetailParts";
import { agentRequest, textOnlyDirectory, type AgentFilePin, type ConnectedRead, type AgentContext, type Directory, type Role, type WorkAgent } from "./work-agent-directory";

export type FilePin = AgentFilePin;
export function AgentFilePicker({ files, change, context, expanded, onPending }: {
  expanded?: boolean; onPending?(value: boolean): void; files: FilePin[]; change(files: FilePin[]): void; context: AgentContext }) {
  const [filesOpen, browse] = useState(!!expanded);
  const library = useTaskLibrary("files", filesOpen);
  return <>
      <details open={filesOpen} onToggle={event => browse(event.currentTarget.open)}>
        <summary>Files &amp; briefs ({files.length})</summary>
        <AgentFileImport onPending={onPending} context={context} files={files} change={change} />
        {filesOpen && <DropdownSelect label="Select a file" floating topLayer searchable value=""
          disabled={files.length >= 39} options={[{ value: "", label: "Choose from Files" },
          ...library.items.filter(f => f.revision && !files.some(file => file.id === f.id))
            .map(file => ({ value: file.id, label: file.name, description: "v" + file.revision }))]}
          onChange={id => {
            const file = library.items.find(item => item.id === id);
            if (file?.revision) change([...files, { id, version: String(file.revision), name: file.name }]);
          }} />}
        {library.hasNextPage && <button type="button" onClick={() => void library.fetchNextPage()}>More files</button>}
      </details>
      {files.map(file => <div className="scheduled-detail-actions" key={file.id}>{file.name} v{file.version}{file.unavailable && " (select again)"}
        <button type="button" onClick={() => change(files.filter(item => item.id !== file.id))}>Remove</button></div>)}
  </>;
}


function validArguments(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    return !!value && typeof value === "object" && !Array.isArray(value);
  } catch { return false; }
}
type Draft = {
  baseDefinitionId?: string;
  tool?: ConnectedRead;
  reads?: AgentRead[];
  github?: { projectId: string; pull: number };
  roleId?: string; roleVersion?: number; name: string; instructions: string;
  actionId?: string; notes: string; files: FilePin[]; pins: AutomationActionPin[]; requestId: string;
};
function start(role?: Role): Draft {
  return {
    roleId: role?.id, roleVersion: role?.version, name: role?.name ?? "", instructions: role?.instructions ?? "",
    notes: "", files: [], pins: [], requestId: crypto.randomUUID(),
  };
}

export type SetupSection = "actions" | "apps" | "files";
export function WorkAgentBuilder({ context, focus, directory, initial, agent, editing, actionId, done, cancelEdit, createAction, origin, initialFiles }: {
  context: AgentContext; directory: Directory; initial?: Role; agent?: WorkAgent;
  editing?: WorkAgent; actionId?: string; focus?: SetupSection;
  done(id: string, runId?: string): Promise<void>;
  cancelEdit?(): void;
  createAction?(): void;
  origin?: { id: string; revision: number; title: string };
  initialFiles?: FilePin[];
}) {
  const textOnly = editing ? !!editing.textOnly : textOnlyDirectory(directory);
  const limited = directory.authoringOnly || textOnly;
  const instructionLimit = textOnly ? 2048 : 20000;
  const [stored, update, clearSubmitted] = useWorkDraft<Draft>([
    limited ? "private-agent-setup" : agent ? "agent-run" : "agent-setup",
    textOnly ? editing?.id : editing?.definitionId, actionId, context.owner.teamId, context.owner.actorId, origin?.id, origin?.revision,
    initialFiles?.map(({ id, version }) => [id, version]), agent?.definitionId ?? initial?.id ?? "custom",
  ]);
  const oneTime = !!agent || !!initialFiles;
  const draft: Draft = stored ?? (editing ? {
    ...start(), name: editing.name, instructions: editing.prompt, baseDefinitionId: editing.definitionId,
    tool: editing.setup?.tool, reads: editing.setup?.tool ? undefined : editing.setup?.reads, github: editing.setup?.github,
    files: editing.setup?.files ?? [], pins: editing.setup?.actions ?? [],
  } : { ...start(initial), files: initialFiles ?? [], actionId });
  const [busy, saving] = useState(false);
  const [preview, show] = useState<Role>();
  const { confirmDialog, resolveConfirmDialog, confirmAction } = useConfirmDialog();
  const toast = useAppToast();
  const lock = useRef(false);
  const role = directory.templates.find(item => item.id === (draft.roleId ?? editing?.templateId));
  const templates = directory.templates;
  const [advanced, showAdvanced] = useState(false);
  const nameOnly = !advanced && !editing && !initial && !oneTime && !origin && !focus &&
    !draft.roleId && !draft.instructions && !draft.pins.length && !draft.files.length &&
    !draft.tool && !draft.github && !draft.reads?.length;
  const catalog = useAutomationActions(context.connection, !nameOnly && !agent && !limited, context.owner, "", draft.pins);
  const [appsOpen, expandApps] = useState(focus === "apps");
  const [importing, setImporting] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => { target.current?.scrollIntoView({ block: "nearest" }); }, [focus]);
  const [service,setService]=useState("");
  const apps=useServiceDirectory(context,!limited && !agent && (appsOpen || !!draft.reads?.length || !!draft.tool || !!draft.github));
  useErrorToast(apps.error, {prefix:"Connections"});
  const actions = editing?.actionCatalog ?? role?.actionIds?.map((id,i)=>({id,label:role.actions[i] ?? id})) ?? [{id:"run",label:"Run"}];
  const legacyId = useRef(crypto.randomUUID());
  const reads = draft.reads ?? (draft.tool && apps.data ? [asSource(draft.tool,apps.data,actions,legacyId.current)] : []);
  const multi = directory.readVersion===1 && apps.data?.readVersion===1;
  const choices = apps.data?.connections.flatMap(app => app.capabilities.map(capability => ({
    value: app.id + "/" + capability, label: capability, description: app.name || app.provider,
    tool: { protocol: app.protocol, connectionId: app.id, capability, arguments: "{}" },
  }))) ?? [];
  const selected = draft.tool ? draft.tool.connectionId + "/" + draft.tool.capability : "";
  const account = choices.find(c => c.value === selected);
  const projects = apps.data?.projects ?? [];
  const [repo,chooseRepo] = useState("");
  const project = projects.find(p => p.id === draft.github?.projectId);
  const pull = draft.github?.pull ?? 0;
  const prompt = draft.instructions.trim();
  const chosen = agent?.actionCatalog?.find(a => a.id === draft.actionId) ??
    agent?.actionCatalog?.find(a => a.label === agent.templateAction) ?? agent?.actionCatalog?.[0];
  const reviewed = (agent?.setup?.reads ?? reads).filter(r=>r.actionIds.includes(chosen?.id ?? actions[0]?.id ?? "run"));
  function set(change: Partial<Draft>) {
    const next = { ...draft, ...change, requestId: crypto.randomUUID() };
    update(next);
  }
  const title = agent?.name ?? draft.name.trim();
  // Directory polling may bring in a rename while Settings is open. Keep the
  // edits under the stable task ID and require review before changing the base.
  const stale = textOnly && editing && draft.baseDefinitionId !== editing.definitionId;
  const unchanged = textOnly && editing && title === editing.name && prompt === editing.prompt;
  const canSave = nameOnly ? !!title : !reviewed.some(r=>r.unavailable) && !importing && !draft.files.some(file => file.unavailable) && (!!agent || (!!title && !!prompt && !stale && !unchanged && prompt.length <= instructionLimit && !catalog.stale &&
    validSources(draft.reads ?? [],actions,apps.data) && (!draft.tool || (!!account && !apps.isError && validArguments(draft.tool.arguments))) &&
    (!draft.github || (!!project && !apps.isError && Number.isSafeInteger(pull) && pull > 0 && pull <= 2147483647)) &&
    (!draft.roleId || role?.version === draft.roleVersion)));
  const blocked = limited && (oneTime || origin || (editing && (!textOnly || editing.access !== "creator")));
  async function save(run: boolean) {
    if (lock.current || !canSave || blocked || (run && (nameOnly || limited || !directory.canRun))) return;
    lock.current = true;
    try {
      const jobTitle = (agent?.actionCatalog?.length ?? 0) > 1 ? chosen?.label ?? title : role?.actions[0] ?? title;
      if (editing && !textOnly && !await confirmAction({
        title: "Save a new version of " + title + "?",
        body: "New tasks use these settings. Existing schedules keep their approved version. Removing an agent file stops runs that require it.",
        confirmLabel: "Save changes",
      })) return;
      const limit = agent ?? directory.defaultModelLimit;
      if (run && !await confirmAction({
        title: "Run a private task with " + title + "?",
        body: [jobTitle, draft.notes, project && project.repo + " #" + pull, ...reviewed.map(describeRead), agent?.setup?.tool && describeRead(agent.setup.tool), ...(agent?.setup?.files ?? []).map(file => "Agent file " + file.name + " v" + file.version), ...draft.files.map(file => "Task file " + file.name + " v" + file.version),
          "Create a private task in OpenPond Cloud using workspace credits and the selected actions.", limit?.modelLimitLabel].filter(Boolean).join("\n"),
        confirmLabel: "Create task and run",
      })) return;
      saving(true);
      update(draft);
      const setup = nameOnly ? { name: title } : textOnly ? {
        name: title, instructions: prompt,
        ...(editing && { editTaskId: editing.id, expectedDefinitionId: draft.baseDefinitionId }),
      } : {
        name: title, instructions: prompt, github: draft.github,
        ...(directory.readVersion===1 ? {readVersion:1,reads:draft.reads?.map(wireRead)} : {tool:draft.tool}),
        ...(editing ? { editTaskId: editing.id, expectedDefinitionId: editing.definitionId }
          : { templateId: role?.id, templateVersion: role?.version }),
        actions: draft.pins, files: oneTime ? [] : draft.files.map(({id, version}) => ({id, version})),
      };
      const saved = agent ? { id: agent.definitionId, readDigest: chosen?.readDigest }
        : await agentRequest<{ id: string; readDigest?: string }>(context, "agents", setup, draft.requestId);
      const receipt = run ? await agentRequest<{ runId: string; linked: boolean }>(
        context, "agents/" + saved.id + "/run", {
          actionId: chosen?.id, readDigest: agent ? chosen?.readDigest : saved.readDigest,
          maxModelMicroUsd: limit?.maxModelMicroUsd,
          activate: !!role && !agent,
          job: { title: jobTitle, notes: draft.notes, files: draft.files.map(({ id, version }) => ({ id, version })) },
        }, draft.requestId,
      ) : null;
      if (receipt && !receipt.linked) {
        toast?.("Run started. Retry to attach the existing receipt.", "error");
        return;
      }
      await done(saved.id, receipt?.runId);
      clearSubmitted(draft);
    } catch (error) { toast?.(error instanceof Error ? error.message : "Unable to save work.", "error"); }
    finally { lock.current = false; saving(false); }
  }
  async function apply(template: Role) {
    if ((draft.name || draft.instructions) && !await confirmAction({
      title: "Use " + template.name + "?", body: "Replace the name and instructions. Your request, files and actions will stay.",
      confirmLabel: "Use template",
    })) return;
    const existing = directory.tasks.find(task => task.access === "creator" && task.templateId === template.id);
    if (existing) { await done(existing.definitionId); return; }
    set({ roleId: template.id, roleVersion: template.version, name: template.name,
      instructions: template.instructions, reads:draft.reads?.map(r=>({...r,actionIds:[]})) });
    show(undefined);
  }
  if (blocked) {
    return <p>Open Agents to set up a private agent in this workspace.</p>;
  }
  if (nameOnly) return <AgentNameForm name={draft.name} busy={busy} change={name => set({ name })}
    create={() => void save(false)} target={textOnly ? "Save now and edit instructions in Settings." : limited || !directory.canRun
      ? "Saves a draft until hosted runs are enabled in this workspace." : "Runs in OpenPond Cloud."}
    setup={() => showAdvanced(true)} />;
  return <>
    <ConfirmDialog state={confirmDialog} onResolve={resolveConfirmDialog} />
    <fieldset className="work-agent-form" disabled={busy}>
      {!agent && <>
        <div className="scheduled-detail-actions">
          {!editing && <img alt="" width={30} height={30} src={"./agents/" + (role?.id ?? "researcher") + ".svg"} />}
          <label className="scheduled-field"><span>Name</span><input maxLength={180} value={draft.name}
          onChange={event => set({ name: event.target.value })} /></label>
        </div>
        <label className="scheduled-field"><span>{textOnly ? "Instructions" : "Prompt"}</span>
          <textarea placeholder={textOnly ? "Describe how this agent should help you" : "Compare my invoices with a payment export"}
            rows={6} value={draft.instructions} maxLength={instructionLimit}
            onChange={event => set({ instructions: event.target.value })} /></label>
        {textOnly && <small>{draft.instructions.length} / {instructionLimit} characters.
          {editing && " Saving creates a new version and keeps your conversation."}</small>}
        {stale && editing && <DetailSection title={"Saved version " + editing.version + " / " + editing.name}>
          <p className="work-agent-prompt">{editing.prompt}</p>
          <button type="button" className="training-button secondary"
            onClick={() => set({ baseDefinitionId: editing.definitionId })}>Keep my edits over this version</button>
        </DetailSection>}
        {!textOnly && !initial && !editing && <DropdownSelect label="Templates" searchable floating topLayer value={preview?.id ?? role?.id ?? ""}
          options={[{ value: "", label: "Browse templates" }, ...templates.map(item =>
            ({ value: item.id, label: item.name, description: item.category }))]}
          onChange={id => show(templates.find(item => item.id === id))} />}
        {preview && <DetailSection title={preview.name}>
          <p>{preview.example}</p><p>{preview.instructions}</p>
          <button type="button" className="training-button secondary" onClick={() => void apply(preview)}>Use template</button>
        </DetailSection>}
        {!limited && <>
        <div ref={focus === "actions" ? target : undefined}><DetailSection title="Actions">
          {(editing?.actionCatalog?.map(a => a.label) ?? role?.actions)?.map(label => <div className="agent-action-row" key={label}>{label}</div>)}
          <AutomationActionPicker catalog={catalog} change={pins => set({ pins })} disabled={busy} />
          {createAction && <button className="training-button secondary" type="button" onClick={createAction}>Create action in Work</button>}
        </DetailSection></div>
        <strong>Access</strong>
        <div ref={focus === "apps" ? target : undefined}>
        <details open={appsOpen} onToggle={e => expandApps(e.currentTarget.open)}>
          <summary>Connections ({reads.length + Number(!!draft.github)})</summary>
          {multi && apps.data && <AgentConnections onService={setService} sources={apps.data} reads={reads} actions={actions}
            suggestions={role?.suggestedProviders} context={context} change={reads=>set({reads,tool:undefined})} refresh={()=>void apps.refetch()}/>}
          {multi && service==="github" && !projects.length && <small>Install the GitHub App for a repository and link it to a project. Your organization may require admin approval.</small>}
          {((projects.length > 0 && (!multi || service==="github")) || draft.github) && <>
            <DropdownSelect label="Repository" searchable floating topLayer value={project?.repo ?? repo}
              options={[{value:"",label:"All repositories"},...Array.from(new Set(projects.map(p=>p.repo))).map(value=>({label:value,value}))]}
              onChange={value=>{chooseRepo(value);set({github:undefined});}}/>
            <DropdownSelect label="GitHub project" searchable floating topLayer value={draft.github?.projectId ?? ""}
              options={[{ value: "", label: "No project" }, ...projects.filter(p=>!repo || p.repo===repo).map(p => ({ value: p.id, label: p.name, description: p.repo }))]}
              onChange={projectId => set({ github: projectId ? { projectId, pull: 0 } : undefined })} />
            {project && multi && <ResourcePicker key={project.id} context={context} field="pull" projectId={project.id}
              onPick={choice=>set({github:{projectId:project.id,pull:Number(choice.value)}})}/>}
            {draft.github && <label className="scheduled-field"><span>Pull request number or URL</span>
              <input type="text" value={pull || ""} onChange={event=>{
                const value=event.target.value.trim();
                const prefix="https://github.com/"+project?.repo+"/pull/";
                const number=value.startsWith(prefix)?value.slice(prefix.length).split(/[?#/]/)[0]:value;
                if(number && !/^\d+$/.test(number))toast?.("Paste a pull request from the selected repository.","error");
                set({github:{projectId:draft.github!.projectId,pull:Number(number)||0}});
              }}/>
              <small>Each run reads the current diff for this pull request. Results stay private.</small>
            </label>}
          </>}
          {!multi && !apps.isLoading && <>
          {apps.isError ? <button type="button" onClick={() => void apps.refetch()}>Retry connections</button> : !choices.length && !apps.isLoading &&
            <p>No automation reads approved. Connect an app in Settings or use Files.</p>}
          <DropdownSelect label="Read operation" searchable floating topLayer value={selected}
            options={[{ value: "", label: "No connection" }, ...choices]}
            onChange={value => set({ tool: choices.find(c => c.value === value)?.tool })} />
          {draft.tool && <>
            <label className="scheduled-field"><span>Read inputs (JSON, no passwords or tokens)</span>
              <textarea rows={3} maxLength={16384} value={draft.tool.arguments}
                onChange={e => set({ tool: { ...draft.tool!, arguments: e.target.value } })} /></label>
            <button type="button" onClick={() => set({ tool: undefined })}>Remove connection</button>
          </>}
          </>}
        </details></div>
        {!oneTime && <div ref={focus === "files" ? target : undefined}>
          <AgentFilePicker expanded={focus === "files"} onPending={setImporting} context={context} files={draft.files} change={files => set({ files })} />
          <small>These file versions are available to this agent on future tasks. Removing a file here keeps it in My files.</small>
        </div>}
        </>}
      </>}
      {origin && <p>Save and return to “{origin.title}” to review its inputs before running.</p>}
      {oneTime && <>
        {agent?.actionCatalog && agent.actionCatalog.length > 1 && <DropdownSelect label="Action" floating topLayer
          value={chosen?.id ?? ""} options={agent.actionCatalog.map(a => ({value: a.id, label: a.label}))}
          onChange={actionId => set({actionId})} />}
        {reviewed.map(r=><small key={r.id}>{describeRead(r)}{r.unavailable && " (reconnect)"}</small>)}
        {agent?.setup?.files.map(f => <small key={f.id}>Agent file {f.name} v{f.version}</small>)}
        {chosen?.description && <small>{chosen.description}</small>}
        <label className="scheduled-field"><span>Task instructions (optional)</span>
          <textarea rows={3} maxLength={16000} value={draft.notes} onChange={event => set({ notes: event.target.value })} />
        </label>
        <AgentFilePicker expanded={focus === "files"} onPending={setImporting} context={context} files={draft.files} change={files => set({ files })} />
        <small>These selections are only for this task.</small>
      </>}
      <div className="scheduled-detail-actions">
        {importing && <small>Finish importing or clear the brief to continue.</small>}
        {editing && cancelEdit && <button type="button" className="training-button secondary" disabled={importing}
          onClick={() => { clearSubmitted(draft); cancelEdit(); }}>Cancel</button>}
        {(!oneTime || origin) && (editing || origin) && <button type="button" className="training-button" disabled={!canSave}
          onClick={() => void save(false)}>{editing ? "Save changes" : "Save agent"}</button>}
        {limited && !editing && <>
          <button type="button" className="training-button" disabled={!canSave} onClick={() => void save(false)}>Save private agent</button>
          <small>Only you can see these instructions. Saving starts no runs.</small>
        </>}
        {!limited && !oneTime && !editing && !origin && <button type="button" className="training-button" disabled={!canSave}
          onClick={() => void save(false)}>Create private agent</button>}
        {oneTime && <button type="button" className="training-button" disabled={!directory.canRun || !canSave || !!agent?.setup?.files.some(f => f.unavailable)}
          onClick={() => void save(true)}>{agent ? "Review task" : "Review and run with new agent"}</button>}
      </div>
    </fieldset>
  </>;
}
