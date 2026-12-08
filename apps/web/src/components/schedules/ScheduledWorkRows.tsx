import type {
  ChatWorkflow,
  DesktopHostedSavedWorkResponse,
  HostedSavedWorkSchedule,
  LocalAgentSchedule,
} from "@openpond/contracts";
import type { ProfileWorkflowDiscovery } from "../../api";
import { formatScheduledRunAt } from "./scheduledWorkFormatting";

export function ProfileWorkflowRow({
  entry,
  onSelect,
  selected,
}: {
  entry: ProfileWorkflowDiscovery["workflows"][number];
  onSelect: () => void;
  selected: boolean;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className="scheduled-list-row"
      onClick={onSelect}
      type="button"
    >
      <span className="scheduled-status-dot" />
      <span className="scheduled-list-copy">
        <span className="scheduled-list-title"><strong>{entry.workflow.label}</strong></span>
        <span>{entry.workflow.description}</span>
        <small>On demand, Source {entry.binding.sourceRevision.slice(0, 10)}</small>
      </span>
    </button>
  );
}

export function LocalScheduleRow({
  cadence,
  onSelect,
  schedule,
  selected,
}: {
  cadence: string;
  onSelect: () => void;
  schedule: LocalAgentSchedule;
  selected: boolean;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className="scheduled-list-row"
      onClick={onSelect}
      type="button"
    >
      <span
        className={`scheduled-status-dot ${schedule.enabled ? "active" : "paused"}`}
      />
      <span className="scheduled-list-copy">
        <span className="scheduled-list-title">
          <strong>{schedule.scheduleName}</strong>
        </span>
        <span>{schedule.localProjectName}</span>
        <small>
          {cadence}
          {schedule.nextRunAt
            ? `, Next ${formatScheduledRunAt(schedule.nextRunAt, schedule.timezone)}`
            : ", No next run"}
        </small>
      </span>
    </button>
  );
}

export function HostedScheduleRow({
  cadence,
  definition,
  onSelect,
  schedule,
  selected,
}: {
  cadence: string;
  definition: DesktopHostedSavedWorkResponse["definitions"][number];
  onSelect: () => void;
  schedule: HostedSavedWorkSchedule;
  selected: boolean;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className="scheduled-list-row"
      onClick={onSelect}
      type="button"
    >
      <span
        className={`scheduled-status-dot ${schedule.enabled ? "active" : "paused"}`}
      />
      <span className="scheduled-list-copy">
        <span className="scheduled-list-title">
          <strong>{definition.name}</strong>
          <small className="scheduled-environment-badge hosted">{definition.workspaceName}</small>
        </span>
        <span>{definition.prompt}</span>
        <small>
          {cadence}
          {schedule.nextRunAt
            ? `, Next ${formatScheduledRunAt(schedule.nextRunAt, schedule.timeZone)}`
            : ", No next run"}
        </small>
      </span>
    </button>
  );
}

export function ChatWorkflowRow({
  cadence,
  onSelect,
  selected,
  workflow,
}: {
  cadence: string;
  onSelect: () => void;
  selected: boolean;
  workflow: ChatWorkflow;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className="scheduled-list-row"
      onClick={onSelect}
      type="button"
    >
      <span className={`scheduled-status-dot ${workflow.enabled ? "active" : "paused"}`} />
      <span className="scheduled-list-copy">
        <span className="scheduled-list-title">
          <strong>{workflow.name}</strong>
          <small className="scheduled-environment-badge">Chat</small>
        </span>
        <span>{workflow.prompt}</span>
        <small>
          Runs in {workflow.sessionTitle}, {cadence}
          {workflow.nextRunAt
            ? `, Next ${formatScheduledRunAt(workflow.nextRunAt, workflow.recurrence.timeZone)}`
            : ", No next run"}
        </small>
      </span>
    </button>
  );
}
