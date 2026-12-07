import { readFeedbackSummary } from "./result-reads";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import type { ExperimentRunDetails } from "openpond-sdk/experiments";
import { useErrorToast } from "../../../app/AppToastContext";
import type { EvaluationExperimentCollectionRecord } from "./experiment-collection-record";
import type { WorkspaceApi } from "./workspace-api";
import { useCatalogVisible } from "./catalog-visibility";

type Grader = ExperimentRunDetails["configuration"]["graders"][number];
type VerdictCounts = { passed: number; graded: number };
type Feedback = {
  experimentId: string;
  executionManifestHash: string;
  caseVerdicts?: VerdictCounts & { total: number };
  graders: Array<{
    id: string;
    feedbackKey: string;
    status: "available" | "unavailable";
    mean: number | null;
    count: number;
    total: number;
    verdicts?: VerdictCounts;
  }>;
};

export function graderColumnKey(grader: Grader) {
  return JSON.stringify([
    grader.feedbackKey,
    grader.release ?? { id: grader.id, version: grader.version, contentHash: grader.contentHash },
  ]);
}

function useFeedbackSummary({ api, id, manifestHash }: { api: WorkspaceApi; id: string; manifestHash: string }, enabled: boolean) {
  const visible = useCatalogVisible();
  return useQuery({
    queryKey: ["experiment-feedback-summary", api.key, id, manifestHash],
    enabled: visible && enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const data = await readFeedbackSummary(() => api.location === "local"
        ? api.local<Feedback>("feedbackSummary", { id }, signal)
        : api.request<Feedback>("feedbackSummary", { id }, signal), signal);
      if (data.experimentId !== id || data.executionManifestHash !== manifestHash)
        throw new Error("These scores belong to another Experiment manifest.");
      return data;
    },
  });
}

export function ExperimentPassCount({ run, label = false }: { run: EvaluationExperimentCollectionRecord; label?: boolean }) {
  const cell = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const hasCompletedCases = run.resultAvailable && run.completed > 0;
  useEffect(() => {
    if (!cell.current || seen || !hasCompletedCases) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(cell.current);
    return () => observer.disconnect();
  }, [seen, hasCompletedCases]);
  const summary = useFeedbackSummary(run, seen && hasCompletedCases);
  const counts = summary.data?.caseVerdicts;
  return <span ref={cell}>
    {hasCompletedCases && summary.isPending ? (
      <span className="evaluation-score-skeleton" role="status" aria-label="Loading pass count" />
    ) : summary.isError ? (
      <button type="button" className="training-text-button" onClick={event => {
        event.stopPropagation();
        void summary.refetch();
      }}>Retry pass count</button>
    ) : counts?.graded ? (
      <span title="Cases that passed all configured graders, out of cases with a verdict from every grader">
        {`${counts.passed}/${counts.graded}`}{label ? " passed" : null}
      </span>
    ) : <span aria-label="No retained pass verdicts">{label ? "— passed" : "—"}</span>}
  </span>;
}

export function ExperimentGraderResults({ run, showOverview = true }: { run: EvaluationExperimentCollectionRecord; showOverview?: boolean }) {
  const summary = useFeedbackSummary(run, run.resultAvailable);
  useErrorToast(summary.error);
  if (!run.resultAvailable) return null;
  if (summary.isPending) return showOverview ? <p role="status">Loading grader results…</p> : null;
  if (summary.error) return showOverview ? <button className="training-text-button" type="button"
    onClick={() => void summary.refetch()}>Retry grader results</button> : null;
  const counts = summary.data.caseVerdicts;
  return <dl className="result-binding-list">
    {showOverview && counts && counts.graded > 0 ? <>
      <dt>Passed all graders</dt>
      <dd>{counts.passed} of {counts.graded} graded cases{counts.graded < counts.total ? ` (${counts.total} admitted)` : ""}</dd>
    </> : null}
    {summary.data.graders.map(grader => {
      const pin = run.graders.find(item => item.id === grader.id && item.feedbackKey === grader.feedbackKey);
      const verdicts = grader.verdicts;
      const measurements = [
        verdicts?.graded ? `${verdicts.passed} of ${verdicts.graded} passed` : null,
        grader.mean !== null ? `Mean score ${grader.mean.toFixed(3)}` : null,
      ].filter(Boolean);
      return <Fragment key={grader.feedbackKey}>
        <dt>{pin?.name ?? grader.feedbackKey}</dt><dd>{measurements.length ? measurements.join(", ") : "No retained score or verdict"}</dd>
      </Fragment>;
    })}
  </dl>;
}

export function ExperimentFeedbackCell({
  api,
  id,
  manifestHash,
  available,
  graders,
  grader,
}: {
  api: WorkspaceApi;
  id: string;
  manifestHash: string;
  available: boolean;
  graders: Grader[];
  grader: Grader;
}) {
  const selected = graders.find((item) => graderColumnKey(item) === graderColumnKey(grader));
  const summary = useFeedbackSummary({ api, id, manifestHash }, Boolean(selected && available));
  if (!selected) return <span>—</span>;
  if (!available) return <span>—</span>;
  if (summary.isPending)
    return (
      <span
        role="status"
        className="evaluation-score-skeleton"
        aria-label="Loading retained grader score"
      />
    );
  if (summary.error)
    return (
      <button
        className="training-text-button"
        title={summary.error.message}
        onClick={(event) => {
          event.stopPropagation();
          void summary.refetch();
        }}
      >
        Retry score
      </button>
    );
  const score = summary.data.graders.find(
    (item) => item.id === selected.id && item.feedbackKey === selected.feedbackKey,
  );
  return score?.status === "available" && score.mean !== null ? (
    <span title={`Mean of ${score.count} persisted values in this Experiment`}>
      {score.mean.toFixed(3)} <small>({score.count})</small>
    </span>
  ) : (
    <span
      title={`${score?.count ?? 0} eligible values. Incomplete or categorical feedback has no complete numeric result.`}
    >
      —
    </span>
  );
}
