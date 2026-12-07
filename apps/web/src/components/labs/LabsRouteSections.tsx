import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { CollectionDetailCell, CollectionDetailsHeading, CollectionDetailsToggle } from "../common/CollectionRowDetails";
import { Fragment, useState } from "react";
import type {
  CreateImproveRun,
  ModelRun,
  TaskCreationSnapshot,
  TrainingStateResponse,
} from "@openpond/contracts";
import type {
  HostedModelProjectCatalog,
  HostedModelProjectLocalState,
} from "../../hooks/hosted-model-project-types";

import type { TrainingWorkspaceProps } from "../training/training-workspace-types";
import { TrainingSuggestions } from "../training/TrainingSuggestions";
import { statusLabel } from "../training/training-model-data";
import {
  ChartColumnStacked,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CircleDashed,
  Loader2,
  XCircle,
} from "../icons";
import { workproductKey, type LabWorkproductSummary } from "./lab-workproducts";
import { LabStatusBadge } from "./LabStatusBadge";
import { BaseModelIcon } from "./BaseModelIcon";
import { HostedModelServeAction } from "./HostedModelServingSetup";
import { DropdownSelect } from "../DropdownSelect";
import type { WorkspaceApi } from "./workspace/workspace-api";
import { benchmarkTaskEfficiency } from "./benchmark-attempt-usage";
import {
  labLifecycleModelRuns,
  labModelJobs,
  labModelVersions,
} from "./lab-models";
import { modelRunEntries } from "./LabModelWorkspace";
import { type LabWorkproductProgression } from "./lab-workproduct-progression";
import type { LabsRouteProps } from "./LabsRoute";

const PAGE_SIZE = 10;
const EMPTY_TIMESTAMP = new Date(0).toISOString();

export type ModelTableRow = {
  key: string;
  local: LabWorkproductSummary | null;
  hosted: HostedModelProjectCatalog["projects"][number] | null;
  updatedAt: string;
};
export function SuggestionsTab({
  training,
  onPlanStarted,
}: {
  training: LabsRouteProps["training"];
  onPlanStarted: () => void;
}) {
  return (
    <section className="labs-suggestions-page" aria-label="Suggestions">
      <div className="labs-suggestions-body">
        <TrainingSuggestions
          training={training.training}
          defaultModel={training.defaultModel}
          preferences={training.preferences}
          reasoningEffort={training.reasoningEffort}
          onPlanStarted={onPlanStarted}
        />
      </div>
    </section>
  );
}

export function computeProfileAgentRunSyncKey(runs: CreateImproveRun[]): string {
  return runs
    .filter((run) =>
      run.target.kind === "agent"
      && ["ready_local", "released", "published_hosted"].includes(run.state)
    )
    .map((run) => `${run.id}:${run.revision}:${run.state}`)
    .sort()
    .join("|");
}

export function WorkproductsTable({
  items,
  loading,
  progressionByKey,
  showType,
  onSelect,
  onUseAgent,
  onUseModel,
  onUseSkill,
}: {
  items: LabWorkproductSummary[];
  loading: boolean;
  progressionByKey: Map<string, LabWorkproductProgression>;
  showType: boolean;
  onSelect: (key: string) => void;
  onUseAgent: (actionId: string, agentName: string) => void;
  onUseModel: (tasksetId: string) => void;
  onUseSkill: (skill: LabWorkproductSummary) => void;
}) {
  if (loading)
    return (
      <div className="labs-table-empty">
        <Loader2 className="spin" size={16} /> Loading workproducts…
      </div>
    );
  if (!items.length)
    return (
      <div className="labs-table-empty">No workproducts match this view.</div>
    );
  return (
    <div className="training-table-wrap">
      <table
        className={`training-data-table labs-workproducts-table${
          showType ? "" : " models-only"
        }`}
      >
        <TechnicalTableHead>
          <tr>
            {showType ? <th>Type</th> : null}
            <th>Name</th>
            <th>Status</th>
            <th>Training</th>
            <th>Evals</th>
            <th>Updated</th>
            <th>
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </TechnicalTableHead>
        <tbody>
          {items.map((item) => {
            const progression = progressionByKey.get(item.key);
            return (
              <tr key={item.key} onClick={() => onSelect(item.key)}>
                {showType ? (
                  <td className="labs-workproduct-type">
                    {titleCase(item.kind)}
                  </td>
                ) : null}
                <td>
                  <button
                    className="labs-workproduct-link"
                    type="button"
                    onClick={() => onSelect(item.key)}
                  >
                    <strong>{item.name}</strong>
                    <span>{item.description}</span>
                  </button>
                </td>
                <td>
                  <LabStatusBadge
                    label={progression?.statusLabel ?? item.status}
                    value={progression?.statusValue ?? item.status}
                  />
                </td>
                <td className="labs-workproduct-training">
                  {workproductTraining(item)}
                </td>
                <td className="labs-workproduct-evals">
                  {workproductEvals(item)}
                </td>
                <td className="labs-workproduct-updated">
                  {item.updatedAt === EMPTY_TIMESTAMP
                    ? "—"
                    : compactUpdatedAt(item.updatedAt)}
                </td>
                <td>
                  <div className="labs-workproduct-actions">
                    {item.kind === "skill" ? (
                      <button
                        className="training-button secondary labs-compact-button labs-workproduct-use"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onUseSkill(item);
                        }}
                      >
                        Use
                      </button>
                    ) : item.kind === "agent" && item.useActionId ? (
                      <button
                        className="training-button secondary labs-compact-button labs-workproduct-use"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onUseAgent(item.useActionId!, item.name);
                        }}
                      >
                        Use
                      </button>
                    ) : item.kind === "model" && item.enabled !== null ? (
                      <button
                        className="training-button secondary labs-compact-button labs-workproduct-use"
                        type="button"
                        disabled={!item.enabled}
                        title={
                          item.enabled
                            ? "Start a bounded chat session with this model"
                            : "Chat is available after a version passes frozen evaluation"
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          onUseModel(item.id);
                        }}
                      >
                        Chat
                      </button>
                    ) : null}
                    <ChevronRight size={15} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ModelsTable({
  rows,
  nextPage,
  loading,
  busyAction,
  runs,
  state,
  servingApi,
  emptyMessage = "No Models yet.",
  onPull,
  onOpenHosted,
  onSyncModel,
  onSelect,
  onOpenRun,
  onUseModel,
  onConfigure,
}: {
  rows: ModelTableRow[];
  nextPage: React.ReactNode;
  loading: boolean;
  busyAction: string | null;
  runs: CreateImproveRun[];
  state: TrainingStateResponse | null;
  servingApi: WorkspaceApi | null;
  emptyMessage?: string;
  onPull: (item: HostedModelProjectCatalog["projects"][number]) => void;
  onOpenHosted: (item: HostedModelProjectCatalog["projects"][number]) => void;
  onSyncModel: (modelId: string) => void;
  onSelect: (key: string) => void;
  onOpenRun: (modelId: string, runKey: string) => void;
  onUseModel: (modelId: string) => void;
  onConfigure: (modelId: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detailsKey, setDetailsKey] = useState<string | null>(null);
  const localProjects = new Map(state?.modelProjects.map(project => [project.id, project]));
  return (
    <div className="training-table-wrap dock-collection-frame">
      <table className="training-data-table labs-models-table dock-collection-table" role="table">
        <TechnicalTableHead>
          <tr>
            <th scope="col" data-row-column="name">Model</th>
            <th scope="col" data-row-column="base-model" data-row-priority="wide">Starting model</th>
            <th scope="col" data-row-priority="detail">Workflow</th>
            <th scope="col" data-row-priority="detail">Adapter</th>
            <th scope="col" data-row-column="status">Readiness</th>
            <th scope="col" data-row-column="runs" data-row-priority="medium">Runs</th>
            <th scope="col" data-row-column="updated" data-row-priority="wide">Updated</th>
            <th scope="col" data-row-priority="detail">
              <span className="sr-only">Actions</span>
            </th>
            <CollectionDetailsHeading />
          </tr>
        </TechnicalTableHead>
        <tbody>
          {!rows.length ? <tr>
            <td colSpan={8}>
              <div className="labs-table-empty">
                {loading ? <span role="status">Loading Models…</span> : emptyMessage}
              </div>
            </td>
          </tr> : null}
          {rows.map((row) => {
            const item = row.local;
            const hosted = row.hosted;
            const project = (item ? localProjects.get(item.id) : null) ?? hosted?.project;
            const setup = project?.trainingSetup;
            const baseModelId = setup?.baseModel?.modelId ?? project?.defaultBaseModel?.modelId;
            const versions = item ? labModelVersions(item, runs, state) : [];
            const current = versions.find((version) => version.current) ?? null;
            const configured = Boolean((setup?.baseModel ?? project?.defaultBaseModel) && setup?.method);
            const runEntries = item
              ? modelRunEntries(
                  labModelJobs(item, runs, state),
                  versions,
                  labLifecycleModelRuns(item, state),
                )
              : [];
            const recentRun = runEntries[0] ?? null;
            const recentRunStatus =
              recentRun?.lifecycleRun?.status ??
              recentRun?.job?.status ??
              "not_run";
            const pulling = hosted
              ? busyAction === `pull-hosted-model-project:${hosted.project.id}`
              : false;
            const opening = hosted ? busyAction === `open-hosted-model-project:${hosted.project.id}` : false;
            const pullable = hosted
              ? hosted.localState === "not_pulled" ||
                hosted.localState === "remote_ahead"
              : false;
            const needsInputs = Boolean(item && hosted?.localState === "not_pulled");
            const name = item?.name ?? hosted?.project.name;
            const description = item?.description ?? hosted?.project.objective;
            const isExpanded = expanded === row.key;
            const detailsExpanded = detailsKey === row.key;
            return (
              <Fragment key={row.key}>
              <tr
                data-collection-expanded={detailsExpanded || undefined}
                onClick={() => { if (!opening) onSelect(row.key); }}
              >
                <td data-row-column="name">
                  <div className="labs-model-table-summary">
                    <button type="button" disabled={opening} className="labs-workproduct-link labs-hosted-project-identity"
                      onClick={(event) => { event.stopPropagation(); onSelect(row.key); }}>
                      <strong>{name}</strong>
                      {opening || description ? <span>{opening ? "Opening…" : description}</span> : null}
                    </button>
                    {hosted ? (
                      <LabStatusBadge
                        label={needsInputs ? "Local + hosted" : hostedLocalStateLabel(hosted.localState)}
                        value={hostedLocalStateTone(hosted.localState)}
                      />
                    ) : (
                      <LabStatusBadge label="Local" />
                    )}
                  </div>
                </td>
                <CollectionDetailsToggle name={name ?? "Model"} expanded={detailsExpanded}
                  onToggle={() => setDetailsKey(detailsExpanded ? null : row.key)} />
                <CollectionDetailCell label="Starting model" column="base-model" priority="wide"><span className="labs-base-model"><BaseModelIcon modelId={baseModelId} />{baseModelId ?? "Unspecified"}</span></CollectionDetailCell>
                <CollectionDetailCell label="Workflow">{setup?.method?.toUpperCase() ?? "Unspecified"}</CollectionDetailCell>
                <CollectionDetailCell label="Adapter">{setup?.recipe?.parameterization === "lora" ? "LoRA" : setup?.recipe?.parameterization === "full" ? "Full weights" : "Unspecified"}</CollectionDetailCell>
                <td data-row-column="status">
                  <div className="labs-model-table-summary">
                    <LabStatusBadge label={recentRun ? statusLabel(recentRunStatus) : current ? "Version ready" : configured ? "Configured" : "Draft"}
                      value={recentRun ? recentRunStatus : current ? "ready" : "prepared"} />
                    {recentRun?.lifecycleRun?.kind === "evaluation" ? <span>{recentModelRunLabel(recentRun.lifecycleRun, runEntries.length)}</span> : null}
                  </div>
                </td>
                <CollectionDetailCell label="Runs" column="runs" priority="medium">
                  {runEntries.length ? (
                    <button className="training-text-button" type="button" aria-expanded={isExpanded}
                      aria-label={`Show recent runs for ${name}`}
                      onClick={(event) => { event.stopPropagation(); setExpanded(isExpanded ? null : row.key); }}>
                      {runEntries.length} {runEntries.length === 1 ? "run" : "runs"}
                    </button>
                  ) : hosted ? "View Model" : "0 runs"}
                </CollectionDetailCell>
                <CollectionDetailCell label="Updated" column="updated" priority="wide" className="labs-models-updated">{compactUpdatedAt(row.updatedAt)}</CollectionDetailCell>
                <CollectionDetailCell label="Actions">
                  <div className="labs-workproduct-actions">
                    {servingApi && hosted && hosted.project.teamId === servingApi.teamId ? <HostedModelServeAction
                      compact api={servingApi} modelId={hosted.project.id} name={hosted.project.name} /> : null}
                    {servingApi && (hosted || item) ? <div onClick={event => event.stopPropagation()}>
                      <DropdownSelect compact floating floatingMenuWidth={226}
                        label={`Cloud actions for ${name ?? "Model"}`} value="" icon={<Cloud size={13} />}
                        disabled={pulling || opening || busyAction === "sync-model-project"}
                        options={[
                          { value: "", label: pulling ? "Pulling…" : busyAction === "sync-model-project" ? "Syncing…" : "Cloud", disabled: true },
                          ...(hosted ? [{ value: "open", label: "Open hosted Model" }] : []),
                          ...(hosted && pullable ? [{
                            value: "pull",
                            label: needsInputs ? "Pull missing inputs" : "Pull local copy",
                            description: needsInputs ? "Download the hosted Dataset packages" : hostedPullTitle(hosted.localState),
                          }] : []),
                          ...(item ? [{ value: "sync", label: "Sync to workspace" }] : []),
                        ]}
                        onChange={value => {
                          if (value === "open" && hosted) onOpenHosted(hosted);
                          if (value === "pull" && hosted) onPull(hosted);
                          if (value === "sync" && item) onSyncModel(item.id);
                        }} />
                    </div> : null}
                    {item && (current || !pullable) ? (
                      <button
                        className="training-button secondary labs-compact-button labs-workproduct-use"
                        disabled={!current}
                        title={
                          current
                            ? "Chat with the active Version"
                            : hosted
                              ? hostedPullTitle(hosted.localState)
                              : "Set a passing Version active before Chat"
                        }
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onUseModel(item.id);
                        }}
                      >
                        Chat
                      </button>
                    ) : null}
                    {item ? <><button type="button" className="training-button secondary labs-compact-button" onClick={(event) => { event.stopPropagation(); onConfigure(item.id); }}>Configure</button><ChevronRight size={15} /></> : null}
                  </div>
                </CollectionDetailCell>
              </tr>
              {isExpanded && item ? <tr className="labs-model-run-history">
                <td colSpan={8}>
                  <ul aria-label={`Recent runs for ${name}`}>
                    {runEntries.slice(0, 5).map(({ key, lifecycleRun, job }) => {
                      const status = lifecycleRun?.status ?? job?.status ?? "not_run";
                      const label = lifecycleRun?.kind === "evaluation" ? "Benchmark run" : "Training run";
                      return <li key={key}>
                        <button type="button" className="training-text-button" onClick={() => onOpenRun(item.id, key)}>
                          {label} ({compactUpdatedAt(lifecycleRun?.updatedAt ?? job?.updatedAt ?? row.updatedAt)})
                        </button>
                        <LabStatusBadge label={statusLabel(status)} value={status} />
                      </li>;
                    })}
                  </ul>
                </td>
              </tr> : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {nextPage}
    </div>
  );
}

function hostedLocalStateLabel(state: HostedModelProjectLocalState): string {
  if (state === "not_pulled") return "Hosted";
  if (state === "up_to_date") return "Local + hosted";
  if (state === "remote_ahead") return "Update available";
  if (state === "local_ahead") return "Local changes";
  if (state === "diverged") return "Diverged";
  return "Local conflict";
}

function hostedLocalStateTone(state: HostedModelProjectLocalState): string {
  if (state === "up_to_date") return "ready";
  if (state === "not_pulled" || state === "remote_ahead") return "prepared";
  if (state === "local_ahead") return "running";
  return "failed";
}

function hostedPullTitle(state: HostedModelProjectLocalState): string {
  if (state === "not_pulled") return "Pull this hosted project locally";
  if (state === "remote_ahead") return "Update the clean local copy from hosted";
  if (state === "up_to_date") return "This project is current locally";
  if (state === "local_ahead") return "Sync local changes before pulling";
  return "Resolve the local and hosted project conflict before pulling";
}

function recentModelRunLabel(run: ModelRun | null, runCount: number): string {
  if (run?.kind === "evaluation") {
    const benchmark = run.evaluation?.benchmarkId === "harness-refiner"
      ? "Harness Refiner 08112026"
      : "Benchmark";
    const outcome = run.receipt?.schemaVersion === "openpond.modelEvaluationReceipt.v1"
      ? run.receipt.attempts?.length
        ? (() => {
            const efficiency = benchmarkTaskEfficiency(run.receipt);
            return `${efficiency.passedTaskCount}/${efficiency.comparedTaskCount} passed`;
          })()
        : titleCase(run.receipt.terminalClassification.replaceAll("_", " "))
      : run.receipt?.schemaVersion === "openpond.modelEvaluationStopReceipt.v1"
        ? "Inconclusive"
      : run.evaluationProgress
        ? `${titleCase(run.evaluationProgress.stage)} ${run.evaluationProgress.completedAttempts}/${run.evaluationProgress.totalAttempts}`
        : statusLabel(run.status);
    return `${benchmark} (${outcome})`;
  }
  return `${runCount} ${runCount === 1 ? "run" : "runs"}`;
}

function workproductTraining(item: LabWorkproductSummary) {
  if (item.kind !== "model") {
    return (
      <span className="labs-workproduct-na" title="Training not applicable">
        —
      </span>
    );
  }
  const label = `${item.trainingRunCount} training ${
    item.trainingRunCount === 1 ? "run" : "runs"
  }`;
  return (
    <span
      className={`labs-workproduct-indicator${
        item.trainingRunCount > 0 ? " active" : ""
      }`}
      title={label}
    >
      <ChartColumnStacked aria-hidden="true" size={15} />
      <strong aria-hidden="true">{item.trainingRunCount}</strong>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function workproductEvals(item: LabWorkproductSummary) {
  const presentation =
    item.evaluationStatus === "passed"
      ? {
          icon: <CheckCircle2 aria-hidden="true" size={16} />,
          label: "Evals passed",
          tone: "positive",
        }
      : item.evaluationStatus === "failed"
      ? {
          icon: <XCircle aria-hidden="true" size={16} />,
          label: "Evals failed",
          tone: "negative",
        }
      : {
          icon: <CircleDashed aria-hidden="true" size={16} />,
          label: "Evals not run",
          tone: "neutral",
        };
  return (
    <span
      className={`labs-workproduct-indicator ${presentation.tone}`}
      title={presentation.label}
    >
      {presentation.icon}
      <span className="sr-only">{presentation.label}</span>
    </span>
  );
}

function compactUpdatedAt(value: string): string {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "2-digit" }),
  }).format(date);
}

export function Pagination({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav className="labs-pagination" aria-label="Pagination">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        Previous
      </button>
      <span>
        {page} of {pages}
      </span>
      <button
        type="button"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
      >
        Next
      </button>
    </nav>
  );
}

export async function finishModelCreation(
  creation: TaskCreationSnapshot,
  training: LabsRouteProps["training"],
  refreshRuns: () => Promise<CreateImproveRun[] | null>,
  setSelectedKey: (key: string | null) => void
) {
  training.onLaunchHandled(training.launchRequest?.id ?? 0);
  if (!creation.materializedTasksetId) return;
  training.onSelectedTasksetIdChange(creation.materializedTasksetId);
  training.onDetailTasksetIdChange(creation.materializedTasksetId);
  const refreshed = await refreshRuns();
  const run = refreshed?.find(
    (candidate) => candidate.id === creation.request.createImproveRunId
  );
  setSelectedKey(
    workproductKey(
      "model",
      run?.target.kind === "model"
        ? run.target.id ?? run.id
        : creation.materializedTasksetId
    )
  );
}

export function creationObjective(
  creation: TaskCreationSnapshot,
  fallback: string
): string {
  return (
    creation.request.objective?.trim() ||
    creation.proposal?.objective.trim() ||
    creation.proposal?.name.trim() ||
    fallback
  );
}

function titleCase(value: string): string {
  return value
    ? `${value[0]!.toUpperCase()}${value.slice(1).replaceAll("_", " ")}`
    : value;
}

export function trainingModelRunSyncKey(
  training: TrainingWorkspaceProps["training"]["payload"]
): string {
  if (!training) return "";
  return [
    ...training.jobs.map((job) => `job:${job.id}:${job.status}`),
    ...training.models.map(
      (model) =>
        `model:${model.id}:${model.status}:${model.artifactId}:${model.jobId}`
    ),
  ]
    .sort()
    .join("|");
}
