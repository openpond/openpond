import { useLayoutEffect, useRef } from "react";
import { ChevronRight } from "../icons";
import { MemberAvatar } from "../navigation/MemberAvatar";
import { formatDuration, profileDurationMs, statusTone, type ActivityRow } from "./activity-records";
import { formatScheduledRunAt, runStatusLabel } from "./scheduledWorkFormatting";

function runDescription(row: ActivityRow) {
  switch (row.source) {
    case "inference": return row.actor.label;
    case "profile": {
      const origin = row.run.metadata?.source === "mcp" ? "MCP" :
        row.run.metadata?.source === "automation" ? "Automation" : runStatusLabel(row.run.triggerType);
      return row.actor ? origin + " by " + row.actor.label : origin;
    }
    case "hosted": return runStatusLabel(row.run.triggerKind);
    case "local":
    case "chat": return runStatusLabel(row.run.trigger);
    default: return row.target;
  }
}

export function ActivityRunList({ selected, runs, select, loadEarlier, loadingEarlier }: {
  selected: ActivityRow;
  runs: ActivityRow[];
  select: (key: string) => void;
  loadEarlier?: () => void;
  loadingEarlier: boolean;
}) {
  const current = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: "nearest" });
  }, [selected.key]);

  return (
    <>
      <h2>{selected.name}</h2>
      <ol aria-label={selected.name + " runs"}>
        {runs.map(row => {
          const active = row.key === selected.key;
          const description = runDescription(row);
          const elapsed = row.source === "inference" ? row.run.providerExecutionMs
            : row.source === "profile" ? profileDurationMs(row.run) : null;
          const actor = row.source === "inference" || row.source === "profile" ? row.actor : undefined;
          return (
            <li key={row.key}>
              <button type="button" ref={active ? current : undefined} aria-current={active || undefined}
                className="activity-history-run" onClick={() => select(row.key)}>
                {actor && <span aria-hidden="true">
                  <MemberAvatar member={actor} index={actor.index} />
                </span>}
                <span className="activity-history-main">
                  <strong title={description}>{description}</strong>
                  <time dateTime={row.when ?? undefined} title={row.when ?? undefined}>
                    {formatScheduledRunAt(row.when, row.zone ?? null, "second")}
                  </time>
                </span>
                <span className="activity-history-result">
                  <span><i className="activity-dot" data-tone={statusTone(row.status)} />{runStatusLabel(row.status)}</span>
                  {elapsed != null && <small title={row.source === "inference" ? "Provider time" : "Run duration"}>
                    {formatDuration(elapsed)}
                  </small>}
                </span>
                <ChevronRight size={13} aria-hidden />
              </button>
            </li>
          );
        })}
      </ol>
      {loadEarlier && <button type="button" className="training-button secondary" disabled={loadingEarlier}
        onClick={loadEarlier}>{loadingEarlier ? "Loading…" : "Load earlier model requests"}</button>}
    </>
  );
}
