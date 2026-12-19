import { useRef, useState } from "react";
import type { ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { useRunLogs } from "../labs/workspace/logs/WorkspaceLogs";
import { PonderSetupDialog } from "./PonderSetupDialog";
import { launchProjectAgent, projectAgentLabel, useProjectAgents } from "./project-agents";
import { ProjectAgentApproval } from "./ProjectAgentApproval";

export function ProjectAgentActions({ connection, owner, projectKey, launchOnly }: {
  launchOnly?: boolean;
  connection: ClientConnection; owner: string; projectKey: string;
}) {
  const catalog = useProjectAgents(connection, owner, projectKey, true);
  useErrorToast(catalog.error);
  const logs = useRunLogs();
  const [open, setOpen] = useState(false);
  const [approvalAgent, setApprovalAgent] = useState<string | null>(null);
  const [assignment, setAssignment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const operation = useRef<{ id: string; text: string } | null>(null);
  useErrorToast(error);

  async function start() {
    const selected = catalog.data;
    if (!selected || catalog.error || busy || !assignment.trim()) return;
    const text = assignment.trim();
    const request = operation.current?.text === text ? operation.current : { id: crypto.randomUUID(), text };
    operation.current = request;
    setBusy(true);
    setError(null);
    try {
      await launchProjectAgent(connection, {
        projectKey, projectCreatedAt: selected.projectCreatedAt, scopeId: selected.scopeId,
        requestId: request.id, assignment: text,
      });
      setOpen(false);
      setAssignment("");
      operation.current = null;
      await catalog.refetch();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Project agents">
    <button type="button" className="training-button" disabled={!catalog.data || Boolean(catalog.error)}
      onClick={() => setOpen(true)}>Start project agent</button>
    {!launchOnly && !catalog.error && catalog.data?.agents.map(agent => <div key={agent.id}>
      <span>{projectAgentLabel(agent.id, agent.createdAt)}</span>
      <button type="button" onClick={() => logs?.openProjectAgent(agent.id, agent.createdAt)}>Open logs</button>
      {agent.needsApproval && <button type="button" onClick={() => setApprovalAgent(agent.id)}>Review approval</button>}
    </div>)}
    {approvalAgent && !catalog.error && catalog.data?.agents.some(agent => agent.id === approvalAgent) &&
      <ProjectAgentApproval connection={connection} projectKey={projectKey} agentId={approvalAgent}
        close={() => { setApprovalAgent(null); void catalog.refetch(); }} />}
    {open && catalog.data && <PonderSetupDialog onClose={() => { if (!busy) setOpen(false); }}>
      <form onSubmit={event => { event.preventDefault(); void start(); }}>
        <h2 id="ponder-setup-title">Start an agent in {catalog.data.projectName}</h2>
        <p>Uses your configured local Chief model.</p>
        <label>Assignment<textarea autoFocus required value={assignment} maxLength={16_000} disabled={busy}
          onChange={event => setAssignment(event.target.value)} /></label>
        <div className="inspection-actions">
          <button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          <button type="submit" disabled={busy || !assignment.trim()}>{busy ? "Starting…" : "Start agent"}</button>
        </div>
      </form>
    </PonderSetupDialog>}
  </section>;
}
