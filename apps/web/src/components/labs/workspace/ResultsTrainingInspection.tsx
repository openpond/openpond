import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { StoredTrainingResultReferenceSchema } from "openpond-sdk/training";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { DropdownSelect } from "../../DropdownSelect";
import { ErrorToast } from "../../common/ErrorToast";
import { TechnicalTableHead } from "../../common/TechnicalTableHead";
import { HostedTrainingStop } from "../HostedTrainingStop";
import { useHostedTrainingRun } from "../use-hosted-training-run";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { useCatalogVisible } from "./catalog-visibility";
import type { TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { ResultTaskHandoff } from "./ResultTaskHandoff";
import { useResultsEvidenceFollow } from "./results-evidence-follow";
import { ResultsEvaluationInspection } from "./ResultsEvaluationInspection";
import { isProjectExecution } from "./project-experiment-scope";
import { matchesResultsTrainingJob, postTrainingCandidateMatches, resultsTrainingApi, resultsTrainingBenchmarkQuery, resultsTrainingResultQuery } from "./results-training-evidence";

const ValidationMetadata = z.object({
  kind: z.enum(["baseline", "candidate"]),
  score: z.number().nullable(),
  metrics: z.object({ taskCount: z.number().int().nonnegative().optional(), targetTaskCount: z.number().int().positive().optional() }).optional(),
});
const SupervisedTrainingMetadata = z.object({
  method: z.literal("sft"),
  optimizerSteps: z.number().int().nonnegative(),
  distinctConsumedExamples: z.number().int().nonnegative(),
});

export function ResultsTrainingInspection({ run, route, navigate }: {
  run: TrainingExperimentCollectionRecord;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
}) {
  const { execution, id } = run;
  const api = resultsTrainingApi(run);
  const { scopedModelProjects } = useProjectMemberships();
  const project = useProjectLearningScope();
  const visible = useCatalogVisible();
  const [selection, setSelection] = useState("");
  const job = execution.job;
  const details = useHostedTrainingRun(api.connection, api.teamId, id, {
    modelProjectId: job.modelProjectId, executionProjectId: run.executionProjectId, includeGraph: false,
  });
  const verified = !details.error && matchesResultsTrainingJob(run, details.detail?.job);
  const evals = verified ? details.detail?.evals ?? null : null;
  const validation = (verified ? details.detail?.outputs.outputs ?? [] : []).flatMap(output => {
    if (output.kind !== "evaluation" || output.jobId !== id) return [];
    const parsed = ValidationMetadata.safeParse(output.metadata);
    return parsed.success ? [{ id: output.id, ...parsed.data }] : [];
  });
  const summary = !details.error && matchesResultsTrainingJob(run, details.summary) ? details.summary : null;
  const candidate = useQuery({
    ...resultsTrainingResultQuery(run),
    enabled: visible && verified && summary?.state === "succeeded",
  });
  const result = verified && !candidate.error ? candidate.data : undefined;
  const version = result?.savedVersion;
  const trainedAdapter = result?.outputs.outputs.find(output => output.kind === "adapter" &&
    output.jobId === id && output.id === result.candidate?.artifact.id);
  const supervised = SupervisedTrainingMetadata.safeParse(trainedAdapter?.metadata.supervisedTraining).data;
  const reference = useQuery({
    queryKey: ["results-training-chat-reference", api.key, id, job.submissionHash, version?.contentHash],
    enabled: visible && Boolean(version && api.actorId),
    retry: false,
    queryFn: async ({ signal }) => {
      if (!version || !api.actorId) throw new Error("A saved Model version is required to attach this training result.");
      const identity = z.object({ teamId: z.string(), apiOrigin: z.url() }).parse(
        await api.request("workspaceIdentity", undefined, signal));
      if (identity.teamId !== api.teamId) throw new Error("The account workspace changed.");
      return StoredTrainingResultReferenceSchema.parse({
        kind: "training_result", location: "cloud", apiOrigin: identity.apiOrigin,
        owner: { teamId: api.teamId, actorId: api.actorId },
        projectId: run.executionProjectId ?? null, jobId: id, modelProjectId: job.modelProjectId,
        portableProjectId: job.portableProjectId, submissionHash: job.submissionHash,
        candidate: version.candidate, executionReceipt: version.executionReceipt,
      });
    },
  });
  const linkedCandidate = Boolean(result && postTrainingCandidateMatches(result, evals));
  const experimentId = linkedCandidate && evals?.experimentIds.includes(selection) ? selection : undefined;
  const experiment = useQuery({
    ...resultsTrainingBenchmarkQuery(run, evals, result, experimentId),
    enabled: visible && Boolean(experimentId),
  });
  const evaluatedHash = version && linkedCandidate && evals?.experimentIds.length ? version.contentHash : undefined;
  const modelId = project.directlyAllows("model", "hosted", job.modelProjectId)
    ? scopedModelProjects.find(model => model.hostedProjectId === job.modelProjectId && model.teamId === api.teamId)?.id
    : undefined;
  const model = useMemo(() => modelId && evaluatedHash ? modelsLocation("versions", modelId, {
    resourceId: `hosted-version:${evaluatedHash}`, projectId: route.projectId,
  }) : undefined, [modelId, evaluatedHash, route.projectId]);
  useResultsEvidenceFollow({ enabled: Boolean(model && !experimentId), model });
  const chatReference = version && !reference.error ? reference.data : undefined;
  const status = verified ? summary ?? details.detail?.job ?? job : job;
  return <section aria-label="Training evidence" className="results-task-inspection">
    <ErrorToast error={details.error ?? candidate.error ?? experiment.error ?? reference.error} prefix="Training evidence">
      <button type="button" onClick={() => {
        if (details.error) void details.refresh();
        if (candidate.error) void candidate.refetch();
        if (experiment.error) void experiment.refetch();
        if (reference.error) void reference.refetch();
      }}>Retry evidence</button>
    </ErrorToast>
    <dl className="result-binding-list">
      <dt>Training progress</dt><dd>{Math.round(status.progress * 100)}%</dd>
      {supervised ? <><dt>Optimizer steps</dt><dd>{supervised.optimizerSteps.toLocaleString()}</dd>
        <dt>Training examples</dt><dd>{supervised.distinctConsumedExamples.toLocaleString()}</dd></>
        : execution.method === "sft" ? <><dt>Training stages</dt><dd>{status.rolloutProgress.groupsCompleted}/{status.rolloutProgress.groupsTarget}</dd></>
        : <><dt>Rollout groups</dt><dd>{status.rolloutProgress.groupsCompleted}/{status.rolloutProgress.groupsTarget}</dd>
          <dt>Optimizer updates</dt><dd>{status.rolloutProgress.optimizerUpdatesApplied} applied, {status.rolloutProgress.optimizerUpdatesSkipped} skipped</dd></>}
      {verified && details.detail?.outputs.receipt && <><dt>Job wall time</dt><dd>{details.detail.outputs.receipt.durationSeconds.toLocaleString()} seconds</dd></>}
    </dl>
    {(isProjectExecution(project, run.executionProjectId) || Boolean(run.executionProjectId &&
      project.deviceTrainingRunProject(id, job.modelProjectId) === run.executionProjectId)) &&
      <HostedTrainingStop key={`${api.key}:${id}`} api={api} onUpdate={details.setSummary} refresh={details.refresh}
        job={summary} />}
    {details.loading ? <p role="status">Loading training evidence…</p> : null}
    {validation.length > 0 && <div className="training-table-wrap">
      <table className="training-data-table" aria-label="Held-out validation">
        <TechnicalTableHead><tr><th>Held-out validation</th><th>Scored</th><th>Score</th></tr></TechnicalTableHead>
        <tbody>{validation.map(({ id, kind, score, metrics }) => <tr key={id}>
          <td>{kind === "baseline" ? "Baseline" : "Candidate"}</td>
          <td>{metrics?.taskCount === undefined ? "—" : metrics.targetTaskCount ? `${metrics.taskCount}/${metrics.targetTaskCount}` : metrics.taskCount}</td>
          <td>{score?.toFixed(3) ?? "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {verified && status.state === "succeeded" && validation.length === 0 && !evals && <p>No evaluation results retained.</p>}
    {evals && <p>Evaluation {evals.state.replaceAll("_", " ")}. {evals.completed} of {evals.total} complete.</p>}
    {(chatReference || model) && <div className="inspection-actions">
      {model && <button type="button" onClick={() => navigate(model)}>Open evaluated version</button>}
      {chatReference && <ResultTaskHandoff teamId={api.teamId} projectId={chatReference.projectId} reference={chatReference} />}
    </div>}
    {Boolean(evals?.experimentIds.length) && result && !linkedCandidate &&
      <p>The retained training result does not identify the evaluated candidate.</p>}
    {linkedCandidate && evals && evals.experimentIds.length > 0 && <DropdownSelect label="Training evaluation" compact floating topLayer
      value={experimentId ?? ""} onChange={setSelection}
      options={[{ value: "", label: "Choose retained evaluation" }, ...evals.experimentIds.map(experiment => ({
        value: experiment, label: `Evaluation ${experiment.slice(-8)}`, description: experiment,
      }))]} />}
    {experimentId && experiment.isPending && <p role="status">Loading training evaluation…</p>}
    {experiment.data && !experiment.error && <ResultsEvaluationInspection key={experiment.data.key} run={experiment.data} embedded
      route={route} navigate={navigate} onOpenGrader={release => navigate(modelsLocation("graders", null, {
        resourceId: release.id, revision: release.revision, contentHash: release.contentHash,
        projectId: route.projectId, executionLocation: "hosted",
      }))} />}
  </section>;
}
