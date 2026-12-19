import { useState, type ComponentProps } from "react";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useRunLogs } from "../labs/workspace/logs/WorkspaceLogs";
import { ProjectAgentApproval } from "../ponder/ProjectAgentApproval";
import { HostedAgentDetails } from "../ponder/HostedAgentDetails";
import { PonderAgentsPanel } from "../ponder/PonderAgentsPanel";
import { useActivity } from "./ActivityMonitor";
import { formatDuration, newestRunFirst, profileDurationMs, runGroup, statusTone, type ActivityRow } from "./activity-records";
import { ActivityRunOutput } from "./ActivityRunOutput";
import { ActivityRunList } from "./ActivityRunList";
import { DetailField, DetailSection, LocalScheduleRunRow, ScheduleDetailPanel } from "./ScheduledWorkDetailParts";
import { formatScheduledRunAt, runStatusLabel } from "./scheduledWorkFormatting";
import { ActivityControls } from "./ActivityControls";
import { actionName, mcpStatus } from "./activity-views";

function LocalActionOutput({ output }: { output: string }) {
  let result: unknown;
  try { result = JSON.parse(output); }
  catch { return <pre className="scheduled-prompt">{output}</pre>; }
  const summary = result && typeof result === "object" && "text" in result && typeof result.text === "string" ? result.text : null;
  return <>
    {summary && <div className="activity-output-text">{summary}</div>}
    <details className="activity-output-json" open={!summary}>
      <summary>Result JSON</summary>
      <pre className="scheduled-prompt">{JSON.stringify(result, null, 2)}</pre>
    </details>
  </>;
}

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
  const group = runGroup(row);
  const linked = inventory.activity.filter(item => {
    if (row.source === "profile" && item.source === "hosted") {
      return item.run.teamId === row.run.teamId && item.run.id === row.run.metadata?.savedWorkRunId;
    }
    return row.source === "hosted" && item.source === "profile" &&
      item.run.teamId === row.run.teamId && item.run.metadata?.savedWorkRunId === row.run.id;
  }).sort(newestRunFirst);
  // Use the unfiltered workspace inventory so a status filter never hides sibling runs.
  const runs = group ? inventory.activity.filter(item => runGroup(item) === group).sort(newestRunFirst) : [];
  const duration = row.source === "profile" ? profileDurationMs(row.run) : null;
  const history = inventory.inference.history;
  const canPage = row.source === "inference" && history.hasNextPage;
  return <ScheduleDetailPanel {...panel} label={row.name} kind="activity" runs={group ? {
    count: runs.length,
    hasMore: canPage,
    render: showDetails => (
      <ActivityRunList selected={row} runs={runs}
        select={key => {
          if (key !== row.key) select(key);
          showDetails();
        }}
        loadEarlier={canPage ? () => void history.fetchNextPage() : undefined}
        loadingEarlier={history.isFetching}
      />
    ),
  } : undefined}>
    <div className="activity-detail-title">
      <h2>{row.name}</h2>
      {row.source === "profile" && <div className="activity-run-status">
        <span><i className="activity-dot" data-tone={statusTone(row.status)} />{runStatusLabel(row.status)}</span>
        {duration != null && <span title="Run duration">{formatDuration(duration)}</span>}
        {row.run.metadata?.source === "mcp" && <span title="Origin">MCP</span>}
        {row.run.metadata?.source === "automation" && <span title="Origin">Automation</span>}
      </div>}
    </div>
    {row.source === "profile" && <ActivityRunOutput key={row.key} run={row.run} connection={connection} scopeKey={scopeKey} />}
    {linked.length > 0 && <DetailSection title={row.source === "profile" ? "Called by" : "Action runs"}>
      {linked.map(item => <button type="button" key={item.key} className="training-button secondary" onClick={() => select(item.key)}>
        {item.source === "profile" ? item.run.selectedEntrypoint?.name || item.name : item.name} ({runStatusLabel(item.status)})
      </button>)}
    </DetailSection>}
    <dl className="scheduled-detail-fields">
      <DetailField label="Target" value={row.target} />
      {row.source === "profile" && row.actor && <DetailField label="Requested by" value={row.actor.label} />}
      {row.when && <DetailField label={row.source === "timer" ? "Next run" : "Created"} value={formatScheduledRunAt(row.when, row.zone ?? null, group ? "second" : "minute")} />}
      {row.source !== "profile" && <DetailField label={row.source === "timer" ? "Last run" : "Status"} value={runStatusLabel(row.status)} />}
      {run && <DetailField label="Trigger" value={runStatusLabel(run.trigger)} />}
      {run?.startedAt && run.completedAt && <DetailField label="Duration" value={((Date.parse(run.completedAt) - Date.parse(run.startedAt)) / 1000).toFixed(1) + " s"} />}
    </dl>
    <ActivityControls key={JSON.stringify([inventory.teamId, inventory.profileRef])} connection={connection} row={row} onClose={panel.onClose} />
    {row.source === "action" && <DetailSection title="Action definition">
      {row.action.description && <p>{row.action.description}</p>}
      <dl className="scheduled-detail-fields">
        {row.profileAgentId && <DetailField label="Profile" value={inventory.profileRef?.profileId ?? "Local"} />}
        <DetailField label="Action ID" value={row.action.id} />
        <DetailField label="Source" value={row.owner} />
        <DetailField label="Runtime" value={row.runtime} />
        <DetailField label="MCP export" value={mcpStatus(row.action)} />
        {row.revision && <DetailField label="Source revision" value={row.revision} />}
        {row.action.invokesModel != null && <DetailField label="Uses a model" value={row.action.invokesModel ? "Yes" : "No"} />}
      </dl>
      <p>MCP export reflects the action configuration. Publication and caller access require separate verification.</p>
      {row.action.inputSchema && <details><summary>Inputs</summary><pre className="scheduled-prompt">{JSON.stringify(row.action.inputSchema, null, 2)}</pre></details>}
      {row.action.outputSchema && <details><summary>Outputs</summary><pre className="scheduled-prompt">{JSON.stringify(row.action.outputSchema, null, 2)}</pre></details>}
    </DetailSection>}
    {row.source === "agentDefinition" && <DetailSection title="Agent definition">
      <dl className="scheduled-detail-fields">
        {row.profileAgentId && <DetailField label="Profile" value={inventory.profileRef?.profileId ?? "Local"} />}
        <DetailField label="Agent ID" value={row.agentId} />
        {row.path && <DetailField label="Source" value={row.path} />}
        {row.actions && <DetailField label="Actions" value={row.actions.join(", ") || "None"} />}
      </dl>
    </DetailSection>}
    {row.source === "inference" && <DetailSection title="Hosted model request">
      <dl className="scheduled-detail-fields">
        <DetailField label="Request ID" value={row.run.requestId} />
        <DetailField label="Model ID" value={row.run.modelId} />
        {row.run.versionHash && <DetailField label="Version" value={row.run.versionHash} />}
        {row.run.servingMode && <DetailField label="Serving" value={runStatusLabel(row.run.servingMode)} />}
        <DetailField label="Requested by" value={row.actor.label} />
        {row.run.completedAt && <DetailField label="Completed" value={formatScheduledRunAt(row.run.completedAt, null)} />}
        {row.run.providerExecutionMs != null && <DetailField label="Provider time" value={row.run.providerExecutionMs + " ms"} />}
        {row.run.usage?.inputTokens != null && <DetailField label="Input tokens" value={String(row.run.usage.inputTokens)} />}
        {row.run.usage?.outputTokens != null && <DetailField label="Output tokens" value={String(row.run.usage.outputTokens)} />}
        {row.run.usage?.totalTokens != null && <DetailField label="Total tokens" value={String(row.run.usage.totalTokens)} />}
        {row.run.viewerAccess === "creator" && <DetailField label="Output retained" value={row.run.outputRetained ? "Yes" : "No"} />}
      </dl>
      {row.run.failureCode && <p className="scheduled-detail-error">{row.run.failureCode}</p>}
    </DetailSection>}
    {row.source === "profile" && <DetailSection title={actionName(row) ? "Action run" : "Agent run"}>
      <dl className="scheduled-detail-fields">
        <DetailField label="Run ID" value={row.run.id} />
        {actionName(row) && <DetailField label="Action" value={actionName(row)!} />}
        <DetailField label="Trigger" value={runStatusLabel(row.run.triggerType)} />
        {row.run.runtimeId && <DetailField label="Runtime" value={row.run.runtimeId} />}
        {row.run.completedAt && <DetailField label="Completed" value={formatScheduledRunAt(row.run.completedAt, null, "second")} />}
      </dl>
      {row.run.status === "runtime_created" && !row.run.sandboxId &&
        <p>No sandbox start has been recorded for this request.</p>}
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
        if (!current) throw new Error("This agent has no Chief control relationship.");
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
      {steps?.actions?.map(call => <details className="activity-output-json" key={call.toolCallId}>
        <summary>{call.actionName} ({runStatusLabel(call.status)})</summary>
        {call.runId && <p>Run {call.runId}</p>}
        {call.output && <LocalActionOutput output={call.output} />}
      </details>)}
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
