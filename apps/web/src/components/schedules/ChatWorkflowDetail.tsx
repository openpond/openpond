import type { PointerEvent as ReactPointerEvent } from "react";
import type { ChatWorkflow, ChatWorkflowRun } from "@openpond/contracts";
import { Pause, Play, RotateCcw, Trash2 } from "../icons";
import { DetailField, DetailSection, ScheduleDetailPanel } from "./ScheduledWorkDetailParts";
import { capitalize, formatScheduledRunAt } from "./scheduledWorkFormatting";
import { recurrenceCadence } from "./chatWorkflowFormatting";

export function ChatWorkflowDetail({
  detailExpanded,
  onClose,
  onDelete,
  onDetailResizeStart,
  onEdit,
  onOpenSession,
  onRetryDelivery,
  onRun,
  onToggle,
  onToggleDetailExpanded,
  pending,
  runs,
  workflow,
}: {
  detailExpanded: boolean;
  onClose: () => void;
  onDelete: () => Promise<void>;
  onDetailResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onEdit?: () => void;
  onOpenSession: (sessionId: string) => void;
  onRetryDelivery: (runId: string) => Promise<void>;
  onRun: () => Promise<void>;
  onToggle: () => Promise<void>;
  onToggleDetailExpanded: () => void;
  pending: boolean;
  runs: ChatWorkflowRun[];
  workflow: ChatWorkflow;
}) {
  const plan = workflow.executionPlan;
  const active = runs.some((run) => run.status === "queued" || run.status === "running");
  return (
    <ScheduleDetailPanel
      detailExpanded={detailExpanded}
      kind={workflow.executionConversation ? "workflow" : "schedule"}
      label={`${workflow.name} details`}
      onClose={onClose}
      onDetailResizeStart={onDetailResizeStart}
      onToggleDetailExpanded={onToggleDetailExpanded}
    >
      <div className="scheduled-detail-header">
        <div>
          <div className="scheduled-detail-title-row">
            <h2>{workflow.executionConversation ? "Automation details" : "Workflow details"}</h2>
            <span>{workflow.enabled ? "Active" : "Paused"}</span>
          </div>
          <p>{workflow.name}</p>
        </div>
      </div>
      <DetailSection title="Prompt">
        <pre className="scheduled-prompt">{workflow.prompt}</pre>
      </DetailSection>
      {!workflow.executionConversation ? <DetailSection title="Profile source">
        {workflow.profileRef && workflow.profileWorkflowId ? (
          <p>{workflow.profileRef.profileId}, workflows/{workflow.profileWorkflowId}/PROMPT.md</p>
        ) : (
          <p className="scheduled-detail-error">{workflow.profileMigrationError ?? "Profile package is unresolved."}</p>
        )}
      </DetailSection> : null}
      <DetailSection title="Schedule">
        <dl className="scheduled-detail-fields">
          <DetailField label={workflow.executionConversation ? "Work setup" : "Runs in"} value={workflow.sessionTitle} />
          <DetailField label="Target" value="This computer" />
          <DetailField label="Time zone" value={workflow.recurrence.timeZone} />
          <DetailField label="Cadence" value={recurrenceCadence(workflow.recurrence)} />
          <DetailField label="Next run" value={formatScheduledRunAt(workflow.nextRunAt, workflow.recurrence.timeZone)} />
          <DetailField label="Last run" value={formatScheduledRunAt(workflow.lastRunAt, workflow.recurrence.timeZone)} />
        </dl>
        {workflow.lastError ? <p className="scheduled-detail-error">{workflow.lastError}</p> : null}
      </DetailSection>
      {plan ? <DetailSection title="Steps">
        <dl className="scheduled-detail-fields">
          <DetailField label="Check" value={plan.check?.kind === "file" ? plan.check.path : plan.check?.operation ?? "Each run starts Work"} />
          <DetailField label="Delivery" value={plan.delivery?.kind === "message" ? plan.delivery.destination : plan.delivery?.kind === "report-file" ? "Local report file" : plan.delivery?.operation ?? "Work conversation"} />
        </dl>
      </DetailSection> : null}
      <div className="scheduled-detail-actions">
        {onEdit ? <button disabled={pending} onClick={onEdit} type="button">Edit</button> : null}
        <button disabled={pending || (Boolean(workflow.executionConversation) && active)} onClick={() => void onRun()} type="button"><RotateCcw size={15} /><span>Run now</span></button>
        <button disabled={pending} onClick={() => void onToggle()} type="button">
          {workflow.enabled ? <Pause size={15} /> : <Play size={15} />}
          <span>{workflow.enabled ? "Pause" : "Resume"}</span>
        </button>
        <button disabled={pending} onClick={() => void onDelete()} type="button"><Trash2 size={15} /><span>Delete</span></button>
      </div>
      <DetailSection title="Runs">
        {runs.length === 0 ? <p className="scheduled-no-runs">No runs yet.</p> : (
          <div className="scheduled-run-list">
            {runs.map((run) => (
              <details className="scheduled-run-row" key={run.id}>
                <summary>
                  <span>
                    <strong>{capitalize(run.status)}</strong>
                    <small>{formatScheduledRunAt(run.createdAt, workflow.recurrence.timeZone)}</small>
                  </span>
                  <span className="scheduled-run-trigger">{capitalize(run.trigger)}</span>
                </summary>
                <div className="scheduled-run-meta">
                  {run.stepResults?.check ? <p>{run.stepResults.check.matched ? "Check matched" : "Check did not match"}</p> : null}
                  {run.stepResults?.delivery?.status ? <p>Delivery {run.stepResults.delivery.status}</p> : null}
                  {run.stepResults?.delivery?.path ? <pre>{run.stepResults.delivery.path}</pre> : null}
                  {run.error ? <pre>{run.error}</pre> : null}
                  <div className="scheduled-detail-actions">
                    {run.turnId ? <button onClick={() => onOpenSession(run.sessionId)} type="button">Open Work</button> : null}
                    {run.status === "failed" && run.stepResults?.work && run.definitionSnapshot?.executionPlan?.delivery?.kind === "report-file" ? (
                      <button disabled={pending} onClick={() => void onRetryDelivery(run.id).catch(() => undefined)} type="button">Retry delivery</button>
                    ) : null}
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
      </DetailSection>
    </ScheduleDetailPanel>
  );
}
