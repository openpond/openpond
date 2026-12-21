import { useWorkDraft } from "../../lib/work-draft";
import { useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { connectionQueryScope } from "../../lib/query-scope";
import type { AutomationActionPin } from "@openpond/contracts";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { ConfirmDialog, useConfirmDialog } from "../common/ConfirmDialog";
import { useTaskLibrary } from "../team-chat/TaskFiles";
import { AgentFileImport } from "./AgentFileImport";
import { AutomationActionPicker, useAutomationActions } from "./AutomationActionPicker";
import { DetailSection } from "./ScheduledWorkDetailParts";
import { agentRequest, type AgentContext, type Directory, type Role, type WorkAgent } from "./work-agent-directory";

export type FilePin = { id: string; version: string; name: string };
export function AgentFilePicker({ files, change, context }: { files: FilePin[]; change(files: FilePin[]): void; context: AgentContext }) {
  const [filesOpen, browse] = useState(false);
  const library = useTaskLibrary("files", filesOpen);
  return <>
      <details open={filesOpen} onToggle={event => browse(event.currentTarget.open)}>
        <summary>Files &amp; ZIPs ({files.length})</summary>
        <AgentFileImport context={context} files={files} change={change} />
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
      {files.map(file => <div className="scheduled-detail-actions" key={file.id}>{file.name} v{file.version}
        <button type="button" onClick={() => change(files.filter(item => item.id !== file.id))}>Remove</button></div>)}
  </>;
}

type ConnectedRead = { protocol: "mcp" | "integration"; connectionId: string; capability: string; arguments: string };
type App = { protocol: ConnectedRead["protocol"]; id: string; name: string | null; provider: string; capabilities: string[] };
function validArguments(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    return !!value && typeof value === "object" && !Array.isArray(value);
  } catch { return false; }
}
type Draft = {
  tool?: ConnectedRead;
  github?: { projectId: string; pull: number };
  roleId?: string; roleVersion?: number; name: string; instructions: string; action: string;
  actionId?: string; notes: string; files: FilePin[]; pins: AutomationActionPin[]; requestId: string;
};
function start(role?: Role): Draft {
  return {
    roleId: role?.id, roleVersion: role?.version, name: role?.name ?? "", instructions: role?.instructions ?? "",
    action: role?.actions[0] ?? "", notes: "", files: [], pins: [], requestId: crypto.randomUUID(),
  };
}

export function WorkAgentBuilder({ context, directory, initial, agent, done, createAction, origin, initialFiles }: {
  context: AgentContext; directory: Directory; initial?: Role; agent?: WorkAgent;
  done(id: string, conversationId?: string): Promise<void>;
  createAction?(): void;
  origin?: { id: string; revision: number; title: string };
  initialFiles?: FilePin[];
}) {
  const [stored, update] = useWorkDraft<Draft>([
    "agent", context.owner.teamId, context.owner.actorId, origin?.id, origin?.revision,
    initialFiles?.map(({ id, version }) => [id, version]), agent?.definitionId ?? initial?.id ?? "custom",
  ]);
  const draft = stored ?? { ...start(initial), files: initialFiles ?? [] };
  const [busy, saving] = useState(false);
  const [preview, show] = useState<Role>();
  const { confirmDialog, resolveConfirmDialog, confirmAction } = useConfirmDialog();
  const toast = useAppToast();
  const lock = useRef(false);
  const role = directory.templates.find(item => item.id === draft.roleId);
  const templates = directory.templates;
  const catalog = useAutomationActions(context.connection, !agent, context.owner, "", draft.pins);
  const [appsOpen, expandApps] = useState(false);
  const apps = useQuery({
    queryKey: ["agent-reads", connectionQueryScope(context.connection), context.owner],
    queryFn: ({ signal }) => agentRequest<{ connections: App[]; projects: { id: string; name: string; repo: string }[] }>(context, "agents/connections", undefined, undefined, signal),
    enabled: !agent && (appsOpen || !!draft.tool || !!draft.github), retry: false, gcTime: 0,
  });
  useErrorToast(apps.error, { prefix: "Connected apps" });
  const choices = apps.data?.connections.flatMap(app => app.capabilities.map(capability => ({
    value: app.id + "/" + capability, label: capability, description: app.name || app.provider,
    tool: { protocol: app.protocol, connectionId: app.id, capability, arguments: "{}" },
  }))) ?? [];
  const selected = draft.tool ? draft.tool.connectionId + "/" + draft.tool.capability : "";
  const account = choices.find(c => c.value === selected);
  const projects = apps.data?.projects ?? [];
  const project = projects.find(p => p.id === draft.github?.projectId);
  const pull = draft.github?.pull ?? 0;
  const lines = [
    draft.github && "Review the selected GitHub pull request. Cite changed paths and the exact commit.",
    draft.action && "Default action — " + draft.action + ".",
    draft.tool && "Use the approved " + draft.tool.capability + " read only for the selected resources.",
    draft.files.length > 0 && "Use only the file revisions selected for this job.",
    ...draft.pins.map(pin => "Available action — " + pin.actionName + "."),
  ].filter(Boolean);
  const prompt = [draft.instructions.trim(), ...lines].join("\n\n");
  function set(change: Partial<Draft>) {
    const next = { ...draft, ...change, requestId: crypto.randomUUID() };
    update(next);
  }
  const title = agent?.name ?? draft.name.trim();
  const canSave = !!agent || (!!title && !!draft.instructions.trim() && prompt.length <= 20000 && !catalog.stale &&
    (!draft.tool || (!!account && !apps.isError && validArguments(draft.tool.arguments))) &&
    (!draft.github || (!!project && !apps.isError && Number.isSafeInteger(pull) && pull > 0 && pull <= 2147483647)) &&
    (!draft.roleId || role?.version === draft.roleVersion));
  async function save(run: boolean) {
    if (lock.current || !canSave) return;
    lock.current = true;
    try {
      if (!run && (draft.files.length || draft.notes.trim()) && !await confirmAction({
        title: "Open chat without starting a task?",
        body: "Your one-time instructions and file selections will be cleared. Imported files stay in My files.",
        confirmLabel: "Open chat",
      })) return;
      const jobTitle = agent?.actionCatalog?.find(a => a.id === draft.actionId)?.label || draft.action || agent?.templateAction || title;
      const limit = agent ?? directory.defaultModelLimit;
      if (run && !await confirmAction({
        title: "Run " + title + " once?",
        body: [jobTitle, draft.notes, project && project.repo + " #" + pull, account && account.description + " / " + account.label, ...draft.files.map(file => file.name + " v" + file.version),
          "Create a private task in OpenPond Cloud using workspace credits and the selected actions.", limit?.modelLimitLabel].filter(Boolean).join("\n"),
        confirmLabel: "Create task and run",
      })) return;
      saving(true);
      update(draft);
      const saved = agent ? { id: agent.definitionId } : await agentRequest<{ id: string }>(context, "agents", {
        name: title, instructions: prompt, templateId: role?.id, templateVersion: role?.version, tool: draft.tool, github: draft.github,
        templateAction: draft.action || undefined, actions: draft.pins.length ? draft.pins : undefined,
      }, draft.requestId);
      const receipt = run ? await agentRequest<{ conversationId: string; linked: boolean }>(
        context, "agents/" + saved.id + "/run", {
          actionId: draft.actionId,
          maxModelMicroUsd: limit?.maxModelMicroUsd,
          activate: !!role && !agent,
          job: { title: jobTitle, notes: draft.notes, files: draft.files.map(({ id, version }) => ({ id, version })) },
        }, draft.requestId,
      ) : null;
      if (receipt && !receipt.linked) {
        toast?.("Run started. Retry to attach the existing receipt.", "error");
        return;
      }
      update(null);
      await done(saved.id, receipt?.conversationId);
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
      action: template.actions[0] ?? "", instructions: template.instructions });
    show(undefined);
  }
  return <>
    <ConfirmDialog state={confirmDialog} onResolve={resolveConfirmDialog} />
    <fieldset className="work-agent-form" disabled={busy}>
      {!agent && <>
        <div className="scheduled-detail-actions">
          <label className="scheduled-field"><span>Name</span><input maxLength={180} value={draft.name}
          onChange={event => set({ name: event.target.value })} /></label>
          {role && !origin && <label><input type="checkbox" role="switch" checked={busy} disabled={!canSave}
            onChange={() => void save(false)} /> Activate</label>}
        </div>
        <label className="scheduled-field"><span>Prompt</span>
          <textarea placeholder="Compare my invoices with a payment export" rows={6} value={draft.instructions}
            onChange={event => set({ instructions: event.target.value })} maxLength={20000} /></label>
        {!initial && <DropdownSelect label="Templates" searchable floating topLayer value={preview?.id ?? role?.id ?? ""}
          options={[{ value: "", label: "Browse templates" }, ...templates.map(item =>
            ({ value: item.id, label: item.name, description: item.category }))]}
          onChange={id => show(templates.find(item => item.id === id))} />}
        {preview && <DetailSection title={preview.name}>
          <p>{preview.example}</p><p>{preview.instructions}</p>
          <button type="button" className="training-button secondary" onClick={() => void apply(preview)}>Use template</button>
        </DetailSection>}
        {role && <DropdownSelect label="Default action" floating topLayer value={draft.action}
          options={role.actions.map(action => ({ value: action, label: action }))} onChange={action => set({ action })} />}
        <details open={appsOpen} onToggle={e => expandApps(e.currentTarget.open)}>
          <summary>Connected apps{draft.tool ? " / " + draft.tool.capability : ""}</summary>
          {(projects.length > 0 || draft.github) && <>
            <DropdownSelect label="GitHub project" searchable floating topLayer value={draft.github?.projectId ?? ""}
              options={[{ value: "", label: "No project" }, ...projects.map(p => ({ value: p.id, label: p.name, description: p.repo }))]}
              onChange={projectId => set({ github: projectId ? { projectId, pull: 0 } : undefined })} />
            {draft.github && <label className="scheduled-field"><span>Pull request number</span>
              <input type="number" min={1} max={2147483647} value={pull || ""}
                onChange={event => set({ github: { projectId: draft.github!.projectId, pull: Number(event.target.value) } })} />
              <small>Each run reads the current diff for this pull request. Results stay private.</small>
            </label>}
          </>}
          <p>Choose one approved read for this agent. The account stays private.</p>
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
        </details>
        <details><summary>Actions</summary>
          <AutomationActionPicker catalog={catalog} change={pins => set({ pins })} disabled={busy} />
          {createAction && <button className="training-button secondary" type="button" onClick={createAction}>Create action in Work</button>}
        </details>
      </>}
      {origin ? <p>Save and return to “{origin.title}” to review its inputs before running.</p> : <>
      {agent?.actionCatalog && agent.actionCatalog.length > 1 && <DropdownSelect label="Action" floating topLayer
        value={draft.actionId ?? agent.actionCatalog.find(a => a.label === agent.templateAction)?.id ?? ""}
        options={agent.actionCatalog.map(a => ({value: a.id, label: a.label}))} onChange={actionId => set({actionId})} />}
      <label className="scheduled-field"><span>{agent ? "New request" : "Run once (optional)"}</span>
        <textarea rows={3} maxLength={16000} value={draft.notes} onChange={event => set({ notes: event.target.value })} />
      </label>
      <AgentFilePicker context={context} files={draft.files} change={files => set({ files })} />
      </>}
      {!!lines.length && !agent && <p>{lines.join(" ")}</p>}
      <div className="scheduled-detail-actions">
        {!agent && (!role || origin) && <button type="button" className="training-button" disabled={!canSave} onClick={() => void save(false)}>{origin ? "Save agent" : "Activate and open chat"}</button>}
        {!origin && <button type="button" className="training-button secondary"
          disabled={!directory.canRun || !canSave || !(draft.notes.trim() || draft.files.length || draft.github)} onClick={() => void save(true)}>
          {agent ? "Review and run" : "Activate and run once"}</button>}
      </div>
    </fieldset>
  </>;
}
