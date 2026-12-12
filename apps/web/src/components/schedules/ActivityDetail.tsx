import { useState, type ComponentProps } from "react";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useRunLogs } from "../labs/workspace/logs/WorkspaceLogs";
import { ProjectAgentApproval } from "../ponder/ProjectAgentApproval";
import { HostedAgentDetails } from "../ponder/HostedAgentDetails";
import { PonderAgentsPanel } from "../ponder/PonderAgentsPanel";
import { useActivity } from "./ActivityMonitor";
import type { ActivityRow } from "./activity-records";
import { DetailField, DetailSection, LocalScheduleRunRow, ScheduleDetailPanel } from "./ScheduledWorkDetailParts";
import { formatScheduledRunAt, runStatusLabel } from "./scheduledWorkFormatting";

export function ActivityDetail({ row, connection, scopeKey, select, openChat, openHosted, ...panel }:
  Omit<ComponentProps<typeof ScheduleDetailPanel>, "children" | "label"> & {
    row: ActivityRow; connection: ClientConnection; scopeKey: string;
    select(key: string): void; openChat(id: string): void; openHosted?: (id: string) => void;
  }) {
  const logs = useRunLogs();
  const { projectKey } = useProjectMemberships();
  const inventory = useActivity();
  const [review, setReview] = useState(false);
  const run = row.source === "chat" || row.source === "local" ? row.run : null;
  const steps = row.source === "chat" ? row.run.stepResults : undefined;
  const plan = row.source === "chat" ? row.run.definitionSnapshot?.executionPlan : undefined;
  return <ScheduleDetailPanel {...panel} label={row.name} kind="activity">
    <div className="scheduled-detail-header"><h2>{row.name}</h2></div>
    <dl className="scheduled-detail-fields">
      <DetailField label="Target" value={row.target} />
      <DetailField label={row.source === "timer" ? "Next run" : "Created"} value={formatScheduledRunAt(row.when, row.zone ?? null)} />
      <DetailField label={row.source === "timer" ? "Last run" : "Status"} value={runStatusLabel(row.status)} />
      {run && <DetailField label="Trigger" value={runStatusLabel(run.trigger)} />}
      {run?.startedAt && run.completedAt && <DetailField label="Duration" value={((Date.parse(run.completedAt) - Date.parse(run.startedAt)) / 1000).toFixed(1) + " s"} />}
    </dl>
    {row.source === "model" && <DetailSection title="Model request">
      <dl className="scheduled-detail-fields">
        <DetailField label="Request ID" value={row.run.requestId} />
        <DetailField label="Provider" value={row.run.provider} />
        <DetailField label="Origin" value={runStatusLabel(row.run.requestKind)} />
        {row.run.durationMs != null && <DetailField label="Request duration" value={row.run.durationMs + " ms"} />}
        {row.run.promptTokens != null && <DetailField label="Input tokens" value={String(row.run.promptTokens)} />}
        {row.run.completionTokens != null && <DetailField label="Output tokens" value={String(row.run.completionTokens)} />}
      </dl>
      {row.run.errorType && <p className="scheduled-detail-error">{row.run.errorType}</p>}
      <div className="scheduled-detail-actions">
        {row.parentKey ? <button type="button" onClick={() => select(row.parentKey!)}>Open parent run</button>
          : row.run.sessionId && <button type="button" onClick={() => openChat(row.run.sessionId!)}>Open chat</button>}
      </div>
    </DetailSection>}
    {row.source === "profile" && <DetailSection title="Profile run">
      <dl className="scheduled-detail-fields">
        <DetailField label="Run ID" value={row.run.id} />
        <DetailField label="Trigger" value={runStatusLabel(row.run.triggerType)} />
        {row.run.runtimeId && <DetailField label="Runtime" value={row.run.runtimeId} />}
        {row.run.completedAt && <DetailField label="Completed" value={formatScheduledRunAt(row.run.completedAt, null)} />}
      </dl>
      {openHosted && row.run.conversationId && <button type="button" className="training-button" onClick={() => openHosted(row.run.conversationId!)}>Open Work</button>}
    </DetailSection>}
    {row.source === "timer" && <DetailSection title="Required operations">
      {row.operations?.map((op, i) => <dl key={i} className="scheduled-detail-fields">
        <DetailField label={op.label} value={op.operation} />
        {op.connection && <DetailField label="Connection" value={op.connection} />}
      </dl>)}
      <p>Access on {row.target.toLowerCase()} is unverified. Check the connection and permissions before running.</p>
      <button type="button" className="training-button secondary" onClick={() => select(row.key)}>Open schedule</button>
    </DetailSection>}
    {row.source === "worker" && <PonderAgentsPanel docked connection={connection} accountScopeKey={scopeKey}
      selectionRequest={{ sessionId: row.agent.session.id, version: 1 }} agents={[row.agent]} onBack={panel.onClose}
      onOpenChat={async id => {
        if (row.agent.session.metadata?.nativeWorker && row.agent.session.hiddenFromDefaultSidebar) {
          await apiFetch(connection, "/v1/sessions/" + encodeURIComponent(id), {
            method: "PATCH", body: JSON.stringify({ hiddenFromDefaultSidebar: false }),
          });
        }
        openChat(id);
      }}
      onControl={async (agent, owner) => {
        const current = inventory.workers.data?.items.find(item => item.session.id === agent.session.id);
        if (!current) throw new Error("This agent has no Pal control relationship.");
        await apiFetch(connection, "/v1/ponder/local/agents/" + encodeURIComponent(agent.session.id) + "/control", {
          method: "POST", body: JSON.stringify({ owner, revision: current.revision }),
        });
        await inventory.workers.refetch();
        if (owner === "user") openChat(agent.session.id);
      }} />}
    {row.source === "coordinator" && <HostedAgentDetails connection={connection} accountScopeKey={scopeKey} assignment={row.agent} />}
    {row.source === "project" && projectKey && <div className="scheduled-detail-actions">
      {logs && <button type="button" onClick={() => logs.openProjectAgent(row.agent.id, row.agent.createdAt)}>Open logs</button>}
      {row.agent.needsApproval && <button type="button" onClick={() => setReview(true)}>Review approval</button>}
      {review && row.agent.needsApproval && <ProjectAgentApproval connection={connection} projectKey={projectKey} agentId={row.agent.id}
        close={() => { setReview(false); void inventory.project.refetch(); }} />}
    </div>}
    {row.source === "hosted" && <DetailSection title="Run">
      <dl className="scheduled-detail-fields">
        <DetailField label="Trigger" value={runStatusLabel(row.run.triggerKind)} />
        <DetailField label="Delivery" value={runStatusLabel(row.run.deliveryStatus)} />
        <DetailField label="Notification" value={runStatusLabel(row.run.notificationStatus)} />
      </dl>
      {row.run.deliveryError && <pre>{row.run.deliveryError}</pre>}
      {openHosted && row.run.conversationId && <button type="button" className="training-button" onClick={() => openHosted(row.run.conversationId)}>Open Work</button>}
    </DetailSection>}
    {row.source === "local" && <DetailSection title="Action">
      <dl className="scheduled-detail-fields">
        <DetailField label="Action" value={row.run.targetAction} />
        {row.run.agentPackageDigest && <DetailField label="Digest" value={row.run.agentPackageDigest} />}
        {row.run.traceArtifactRef && <DetailField label="Trace" value={row.run.traceArtifactRef} />}
        {row.run.exitCode != null && <DetailField label="Exit code" value={String(row.run.exitCode)} />}
      </dl>
      <LocalScheduleRunRow run={row.run} />
      {row.run.result && <pre className="scheduled-prompt">{JSON.stringify(row.run.result, null, 2)}</pre>}
    </DetailSection>}
    {row.source === "chat" && <DetailSection title="Run history">
      {steps?.check && <p>{plan?.check && "operation" in plan.check ? plan.check.operation : "Check"} {steps.check.matched ? "matched" : "did not match"}</p>}
      {steps?.work && <pre className="scheduled-prompt">{steps.work.output}</pre>}
      {steps?.delivery && <p>{plan?.delivery && "operation" in plan.delivery ? plan.delivery.operation : "Delivery"} {steps.delivery.status}</p>}
      {steps?.delivery?.path && <pre>{steps.delivery.path}</pre>}
      {row.run.error && <pre className="scheduled-detail-error">{row.run.error}</pre>}
      {row.run.turnId && <button type="button" className="training-button" onClick={() => openChat(row.run.sessionId)}>Open Work</button>}
    </DetailSection>}
    {row.scheduleKey && <div className="scheduled-detail-actions">
      <button type="button" onClick={() => select(row.scheduleKey!)}>Open schedule</button>
    </div>}
  </ScheduleDetailPanel>;
}
