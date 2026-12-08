import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { parseAndVerifyTrainingResult, StoredTrainingResultReferenceSchema } from "openpond-sdk/training";
import { verifyExperimentRunDetails } from "openpond-sdk/experiments";
import { apiFetch } from "../../../api/api-client";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { DropdownSelect } from "../../DropdownSelect";
import { ErrorToast } from "../../common/ErrorToast";
import { HostedTrainingStop } from "../HostedTrainingStop";
import { useHostedTrainingRun } from "../use-hosted-training-run";
import { modelsLocation, type ModelsRoute } from "../models-route";
import { useCatalogVisible } from "./catalog-visibility";
import { hostedExperimentRecord, type TrainingExperimentCollectionRecord } from "./experiment-collection-record";
import { ResultTaskHandoff } from "./ResultTaskHandoff";
import { useResultsEvidenceFollow } from "./results-evidence-follow";
import { ResultsEvaluationInspection } from "./ResultsEvaluationInspection";
import { isProjectExecution } from "./project-experiment-scope";

export function ResultsTrainingInspection({ run, route, navigate }: {
  run: TrainingExperimentCollectionRecord;
  route: ModelsRoute;
  navigate: (route: ModelsRoute) => void;
}) {
  const { api, execution, id } = run;
  const { scopedModelProjects } = useProjectMemberships();
  const project = useProjectLearningScope();
  const visible = useCatalogVisible();
  const [selection, setSelection] = useState("");
  const job = execution.job;
  const details = useHostedTrainingRun(api.connection, api.teamId, id, {
    modelProjectId: job.modelProjectId, executionProjectId: run.executionProjectId, includeGraph: false,
  });
  const verified = details.detail?.job.submissionHash === job.submissionHash;
  const evals = verified && details.detail?.evals?.teamId === api.teamId && details.detail.evals.jobId === id
    ? details.detail.evals : null;
  const candidate = useQuery({
    queryKey: ["results-training-candidate", api.key, id, job.submissionHash],
    enabled: visible && verified && details.summary?.state === "succeeded",
    retry: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ teamId: api.teamId });
      if (run.executionProjectId) params.set("projectId", run.executionProjectId);
      const result = await parseAndVerifyTrainingResult(await apiFetch(api.connection,
        `/v1/training/hosted-jobs/${encodeURIComponent(id)}/result?${params}`, { signal }), { jobId: id, teamId: api.teamId });
      if (result.job.modelProjectId !== job.modelProjectId || result.job.submissionHash !== job.submissionHash)
        throw new Error("The retained candidate differs from the selected training run.");
      if (!result.savedVersion || !api.actorId) return { result, reference: null };
      const identity = z.object({ teamId: z.string(), apiOrigin: z.url() }).parse(
        await api.request("workspaceIdentity", undefined, signal));
      if (identity.teamId !== api.teamId) throw new Error("The account workspace changed.");
      const version = result.savedVersion;
      return { result, reference: StoredTrainingResultReferenceSchema.parse({
        kind: "training_result", location: "cloud", apiOrigin: identity.apiOrigin,
        owner: { teamId: api.teamId, actorId: api.actorId },
        projectId: run.executionProjectId ?? null, jobId: id, modelProjectId: job.modelProjectId,
        portableProjectId: job.portableProjectId, submissionHash: job.submissionHash,
        candidate: version.candidate, executionReceipt: version.executionReceipt,
      }) };
    },
  });
  const experimentId = evals?.experimentIds.includes(selection) ? selection : null;
  const experiment = useQuery({
    queryKey: ["results-training-evaluation", api.key, id, evals?.planHash, experimentId],
    enabled: visible && Boolean(experimentId),
    retry: false,
    queryFn: async ({ signal }) => {
      const value = await verifyExperimentRunDetails(await api.request("experiment", { id: experimentId }, signal));
      if (value.summary.id !== experimentId || value.summary.teamId !== api.teamId ||
          (value.request.project?.id ?? null) !== (run.executionProjectId ?? null))
        throw new Error("This Benchmark does not belong to the training run's Project.");
      return hostedExperimentRecord(api, value);
    },
  });
  const version = !candidate.error ? candidate.data?.result.savedVersion : undefined;
  const evaluatedHash = version && evals?.candidate?.id === version.candidate.artifact.id &&
    evals.candidate.contentHash === version.candidate.artifact.contentHash ? version.contentHash : undefined;
  const modelId = project.directlyAllows("model", "hosted", job.modelProjectId)
    ? scopedModelProjects.find(model => model.hostedProjectId === job.modelProjectId && model.teamId === api.teamId)?.id
    : undefined;
  const model = useMemo(() => modelId && evaluatedHash ? modelsLocation("versions", modelId, {
    resourceId: `hosted-version:${evaluatedHash}`,
  }) : undefined, [modelId, evaluatedHash]);
  useResultsEvidenceFollow({ enabled: Boolean(model && !experimentId), model });
  const reference = !candidate.error ? candidate.data?.reference : undefined;
  const status = verified ? details.summary ?? job : job;
  return <section aria-label="Training evidence" className="results-task-inspection">
    <ErrorToast error={details.error ?? candidate.error ?? experiment.error} prefix="Training evidence">
      <button type="button" onClick={() => {
        if (details.error) void details.refresh();
        if (candidate.error) void candidate.refetch();
        if (experiment.error) void experiment.refetch();
      }}>Retry evidence</button>
    </ErrorToast>
    <dl className="result-binding-list">
      <dt>Training progress</dt><dd>{Math.round(status.progress * 100)}%</dd>
      <dt>Rollout groups</dt><dd>{status.rolloutProgress.groupsCompleted}/{status.rolloutProgress.groupsTarget}</dd>
      <dt>Optimizer updates</dt><dd>{status.rolloutProgress.optimizerUpdatesApplied} applied, {status.rolloutProgress.optimizerUpdatesSkipped} skipped</dd>
      {verified && details.detail?.outputs.receipt && <><dt>Recorded duration</dt><dd>{details.detail.outputs.receipt.durationSeconds.toLocaleString()} seconds</dd></>}
    </dl>
    {(isProjectExecution(project, run.executionProjectId) || Boolean(run.executionProjectId &&
      project.deviceTrainingRunProject(id, job.modelProjectId) === run.executionProjectId)) &&
      <HostedTrainingStop key={`${api.key}:${id}`} api={api} onUpdate={details.setSummary} refresh={details.refresh}
        job={!details.error && details.summary?.submissionHash === job.submissionHash ? details.summary : null} />}
    {details.loading ? <p role="status">Loading training evidence…</p> : null}
    {!details.loading && !details.error && !evals && <p>No post-training task results retained.</p>}
    {evals && <p>Evaluation {evals.state.replaceAll("_", " ")}. {evals.completed} of {evals.total} complete.</p>}
    {(reference || model) && <div className="inspection-actions">
      {model && <button type="button" onClick={() => navigate(model)}>Open evaluated version</button>}
      {reference && <ResultTaskHandoff teamId={api.teamId} projectId={reference.projectId}
        reference={reference} output={null} contexts={[{
          scopeId: `results-training:${reference.executionReceipt.contentHash}`, selectionVersion: 1,
          executionLocation: "cloud", resources: [], results: [reference],
        }]} />}
    </div>}
    {Boolean(evals?.experimentIds.length) && <DropdownSelect label="Training evaluation" compact floating topLayer
      value={experimentId ?? ""} onChange={setSelection}
      options={[{ value: "", label: "Choose retained evaluation" }, ...evals!.experimentIds.map(experiment => ({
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
