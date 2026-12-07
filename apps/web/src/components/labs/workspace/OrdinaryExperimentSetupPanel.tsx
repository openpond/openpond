import type { ExperimentSetupPanelProps } from "./ExperimentSetupPanel";
import { ErrorToast } from "../../common/ErrorToast";
import { DropdownSelect } from "../../DropdownSelect";
import { modelDisplayLabel } from "../../../lib/model-display";
import { ReviewedExperimentScheduleControl } from "./ReviewedExperimentScheduleControl";
import { ClaudeCodeChoice } from "../../human-review/ClaudeCodeChoice";
import { TrainedVersionExperimentControl } from "../TrainedVersionExperimentControl";
import { LocalInferenceChoice } from "../../human-review/LocalInferenceChoice";
import { useRef, useState } from "react";
import { canonicalJson, ExperimentDraftSchema } from "openpond-sdk/training";
import { ExperimentTypeControl } from "./ExperimentTypeControl";
import { ChatContextSelectionSchema, LocalExperimentRecordSchema, LocalExperimentRunFromReleaseSchema } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { contentHash } from "@openpond/harness";
import { RunExperimentSchema, groupDatasetGraders, canonicalDatasetGraderSelection, type ExperimentRunDetails, type RunExperiment, type PreparedHarnessExperimentSchema } from "openpond-sdk/experiments";
import type { ModelTasksetRunRequest } from "openpond-sdk/model-taskset-runs";
import type { HostedTasksetSummary } from "openpond-sdk/taskset-catalog";
import type { z } from "zod";
import { modelsRouteFromLocation } from "../models-route";
import { useDraftNavigation } from "../useDraftNavigation";
import { ExperimentAdvancedSettings } from "./ExperimentAdvancedSettings";
import { ExperimentSourceControls } from "./ExperimentSourceControls";
import { useExperimentSources } from "./useExperimentSources";
import { EvaluationCard } from "./EvaluationPresentation";
import { DatasetSetupGraders } from "./DatasetSetupGraders";
import { ReleasedDatasetPicker } from "./ReleasedDatasetPicker";
import { useDatasetPopulation } from "./useDatasetPopulation";
import { experimentPopulation } from "./experiment-population";
import { useExperimentSetupTransition } from "./useExperimentSetupTransition";
import { useEvaluationSetup } from "./EvaluationSetupState";
import { WorkspacePanel } from "./WorkspacePanel";
import { BenchmarkVersionChoice, type BenchmarkVersionChoiceValue } from "./BenchmarkVersionChoice";

type Prepared = z.infer<typeof PreparedHarnessExperimentSchema>;
export function OrdinaryExperimentSetupPanel({
  api,
  inventory,
  route,
  navigate,
  onSaved,
  dispatch,
  onClose,
  onSaveDraft,
  bindBenchmark,
  recoverBenchmark,
  retainedBenchmark,
  savedBenchmarkVersions,
}: ExperimentSetupPanelProps) {
  const setup = useEvaluationSetup();
  const draft = setup.draft!;
  const { name, release, prompt, seed } = draft;
  const originalVersion = setup.startingModel?.source === "trained" ? {
    version: setup.startingModel.trainedVersion, label: setup.startingModel.label,
  } : null;
  const [selectedVersion, setSelectedVersion] = useState<BenchmarkVersionChoiceValue | null>(null);
  const runTarget = originalVersion ? selectedVersion ?? originalVersion : null;
  const trainedVersion = runTarget?.version;
  const benchmarkBaseline = setup.initialExperiment?.benchmarkBaseline;
  const hostedVersionDraft = Boolean(originalVersion && setup.storedRecord && !bindBenchmark);
  const comparisonVersions = retainedBenchmark?.versions ?? savedBenchmarkVersions;
  const modelId = trainedVersion?.request.baseModel.modelId ?? draft.modelId;
  const budget = draft.budget ?? Number.NaN,
    outputTokens = draft.outputTokens ?? Number.NaN;
  const existing = setup.existing;
  const localRuntime =
    api.location === "local" && draft.mode === "model" ? draft.localRuntime : undefined;
  const patch = (value: Partial<typeof draft>) =>
    setup.setDraft((previous) => (previous ? { ...previous, ...value } : previous));
  const project = inventory?.projects.projects.find((item) => item.id === api.projectId);
  const sources = useExperimentSources(api, inventory, draft, existing);
  const profileMode = draft.mode === "model_harness_profile";
  const sourceUnavailable = sources.unavailable;
  const [error, setError] = useState<string | null>(null);
  const [reviewConfiguration, setReviewConfiguration] = useState<{
    key: string;
    configuration: RunExperiment;
    benchmarkRevision?: number;
  } | null>(null);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [working, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const busy = working || reviewing;
  const [savingDraft, setSavingDraft] = useState(false);
  const active = useRef(false);
  const preparedRunOperation = useRef<Awaited<ReturnType<typeof api.operation>> | null>(null);
  const localDataset = sources.local.data?.profiles.find(
    (item) => item.taskset.id === release?.id && item.taskset.contentHash === release.contentHash,
  );
  const sourceReady = api.location !== "local" || draft.mode === "model" || sources.local.isSuccess;
  const population = useDatasetPopulation(api, release, localDataset?.id, sourceReady);
  const selectedTasks = release
    ? population.data?.items.filter((task) => setup.selected(release, task.id)) ?? []
    : [];
  const needsFrozenSelection = Boolean(trainedVersion && selectedTasks.some((task) => task.split !== "frozen_eval"));
  const selectedFrozenTasks = needsFrozenSelection ? selectedTasks.filter((task) => task.split === "frozen_eval") : [];
  const frozenTasks = needsFrozenSelection
    ? population.data?.items.filter((task) => task.split === "frozen_eval") ?? []
    : [];
  const choices = population.data ? groupDatasetGraders(population.data.graders) : [];
  const graders = release
    ? (draft.graderChoices[release.contentHash] ??
      (existing?.request.taskset.contentHash === release.contentHash
        ? existing.graders.map((grader) => ({
            id: grader.id,
            version: grader.version,
            contentHash: grader.contentHash,
            mappings: grader.mappings ?? [],
          }))
        : choices.length <= 100
          ? choices.map(({ grader }) => ({
              id: grader.id,
              version: grader.version,
              contentHash: grader.contentHash,
              mappings: [],
            }))
          : []))
    : [];
  let graderConflict: string | null = null;
  let canonicalGraders = graders;
  if (population.data) {
    try {
      canonicalGraders = canonicalDatasetGraderSelection(
        graders.map((selection) => {
          const pin = population.data!.graders.find(
            (item) =>
              item.id === selection.id &&
              item.version === selection.version &&
              item.contentHash === selection.contentHash,
          );
          if (!pin)
            throw new Error(
              "A selected grader is no longer in this exact Dataset release. Choose its released grader again.",
            );
          return { ...pin, mappings: selection.mappings };
        }),
      ).map(({ id, version, contentHash, mappings }) => ({
        id,
        version,
        contentHash,
        mappings,
      }));
    } catch (cause) {
      graderConflict = cause instanceof Error ? cause.message : String(cause);
    }
  }
  const models = useQuery({
    queryKey: ["evaluation-workspace", api.key, "modelChoices", release?.contentHash],
    enabled: Boolean(release) && !localDataset && sourceReady && !trainedVersion,
    queryFn: ({ signal }) =>
      api.request<{
        available: boolean;
        unavailableReason: string | null;
        models: Array<{ id: string; name: string }>;
      }>("modelChoices", { taskset: release }, signal),
  });
  const sampling = useQuery({
    queryKey: ["evaluation-workspace", api.key, "samplingModels"],
    queryFn: ({ signal }) =>
      api.request<{
        models: Array<{ id: string; name: string; supportsSampling: boolean }>;
      }>("graderModels", {}, signal),
  });
  const availableModels = release && !localDataset ? models.data?.models : sampling.data?.models;
  const supportsSampling =
    sampling.data?.models.find((item) => item.id === modelId)?.supportsSampling === true;
  const summary = useQuery({
    queryKey: ["evaluation-workspace", api.key, "resolveDataset", release?.contentHash],
    enabled: Boolean(release) && !localDataset && sourceReady,
    queryFn: ({ signal }) =>
      api.request<HostedTasksetSummary>("resolveDataset", { release }, signal),
  });
  const guard = useDraftNavigation({
    name: "Benchmark setup",
    dirty: setup.evaluationDirty || setup.operationDraftDirty,
    busy,
    onLeave: () => {
      setup.close();
      // The chat sidebar can keep its editor mounted after the form is closed.
      if (retainedBenchmark) onClose?.();
    },
    retainForDestination(destination) {
      const next = modelsRouteFromLocation(new URL(destination, window.location.origin));
      return Boolean(
        next &&
        ["datasets", "graders", "experiments"].includes(next.page) &&
        (next.collection !== "drafts" || next.resourceId === setup.initialExperiment?.id) &&
        (next.projectId ?? null) === api.projectId &&
        (next.executionLocation ?? "hosted") === api.location,
      );
    },
  });
  useExperimentSetupTransition(guard, setup.operationType === "evaluate");
  function reviewTasks() {
    if (!release || (!summary.data && !localDataset)) return;
    if (localDataset) {
      guard.allowNextNavigation();
      navigate({
        ...route,
        page: "datasets",
        resourceId: localDataset.id,
        datasetKind: "release",
        revision: release.revision,
        contentHash: release.contentHash,
        detailTab: "tasks",
        executionId: null,
        passId: null,
        after: null,
        query: "",
      });
      return;
    }
    const review = setup.reviewRoute;
    guard.allowNextNavigation();
    navigate(
      review
        ? { ...review, detailTab: "tasks", after: null }
        : {
            ...route,
            page: "datasets",
            resourceId: summary.data!.id,
            datasetKind: "release",
            revision: release.revision,
            contentHash: release.contentHash,
            detailTab: "tasks",
            collection: "default",
            executionId: null,
            passId: null,
            after: null,
            query: "",
          },
    );
  }
  const operationForSetup = api.location === "local" ? api.localOperation : api.operation;
  async function prepareConfiguration(): Promise<RunExperiment> {
    if (active.current) throw new Error("The Benchmark setup is already preparing.");
    active.current = true;
    setBusy(true);
    setError(null);
    try {
      if (setup.startingModel?.source === "steering")
        throw new Error(
          "This evaluation owner cannot apply the saved steering profile. Choose another starting model or use neuron steering.",
        );
      if (trainedVersion && (!bindBenchmark || !onSaveDraft || api.location !== "hosted" || trainedVersion.teamId !== api.teamId || draft.mode !== "model"))
        throw new Error(
          "Open the saved version's workspace and choose managed model evaluation.",
        );
      if (!name.trim()) throw new Error("Name this Benchmark.");
      if (reviewIssue) throw new Error(reviewIssue);
      if (sourceUnavailable) throw new Error(sourceUnavailable);
      if (graderConflict) throw new Error(graderConflict);
      if (draft.mode === "model_harness" && prompt.trim())
        throw new Error(
          "Released Harness instructions are immutable. Clear the additional system instructions before running this composition.",
        );
      if (
        !profileMode &&
        ((draft.temperature ?? 0) !== 0 || (draft.topP ?? 1) !== 1) &&
        !supportsSampling
      )
        throw new Error(
          "This model does not support sampling overrides. Clear them in Advanced settings or choose a supported model.",
        );
      let request: ModelTasksetRunRequest;
      const scope = project
        ? {
            id: project.id,
            revision: project.revision,
            contentHash: contentHash(project.content),
            targetId: draft.mode === "model" ? null : (sources.selected?.id ?? null),
          }
        : undefined;
      if (profileMode) {
        const localProfile = sources.profile,
          hostedProfile = sources.profileTarget;
        const target = api.location === "local" ? localProfile : hostedProfile;
        if (!target) throw new Error("Choose an authorized compatible Profile evaluation.");
        const operation = await operationForSetup("prepareHarness", {
          target,
          modelId,
          budget,
        });
        const input =
          api.location === "local" && localProfile
            ? {
                operationId: operation.id,
                profileRepositoryId: localProfile.profileRef.repositoryId,
                definitionId: localProfile.definitionId,
                profileRef: localProfile.profileRef,
                profileSource: {
                  sourceRevision: localProfile.sourceRevision,
                  harnessRelease: localProfile.harnessRelease,
                },
                modelId,
                maximumCostUsd: budget,
              }
            : {
                operationId: operation.id,
                profileRepositoryId: hostedProfile!.profileRepositoryId,
                definitionId: hostedProfile!.source.definitionId,
                modelId,
                maximumCostUsd: budget,
              };
        const prepared =
          api.location === "local"
            ? await api.local<Prepared>("prepareHarness", input)
            : await api.request<Prepared>("prepareHarness", input);
        if (
          !release ||
          prepared.request.taskset.id !== release.id ||
          prepared.request.taskset.contentHash !== release.contentHash
        )
          throw new Error(
            "This Profile evaluation is bound to a different Dataset release. Choose its exact compatible Dataset.",
          );
        if (prepared.request.population.some((member) => !setup.selected(release, member.taskId)))
          throw new Error(
            "This Profile evaluation requires all of its declared tasks and seeds. Restore its full task selection before running.",
          );
        if (
          population.data?.items.some(
            (task) =>
              setup.selected(release, task.id) &&
              !prepared.request.population.some((member) => member.taskId === task.id),
          )
        )
          throw new Error(
            "This Profile evaluation supports only its declared task set. Review tasks and select exactly that set.",
          );
        request = {
          ...prepared.request,
          name: name.trim(),
          ...(scope ? { project: scope } : {}),
        };
      } else {
        if (!population.data || !release) throw new Error("Select a published Dataset version.");
        const tasks = selectedTasks;
        if (!tasks.length) throw new Error("Select at least one task in the Dataset Tasks table.");
        const members = experimentPopulation({
          existing,
          release,
          taskIds: tasks.map((task) => task.id),
          seedText: seed,
          createReceiptId: (taskId, environmentSeed) =>
            `evaluation-${contentHash([api.key, name, release.contentHash, modelId, prompt, taskId, environmentSeed]).slice(0, 32)}`,
        });
        if (!canonicalGraders.length || canonicalGraders.length > 100)
          throw new Error("Select between one and 100 Dataset graders.");
        if (!trainedVersion && !localRuntime && !availableModels?.some((model) => model.id === modelId))
          throw new Error(models.data?.unavailableReason ?? "Choose a supported hosted model.");
        request = {
          schemaVersion: "openpond.modelTasksetRunRequest.v1",
          operationId: (
            await operationForSetup("setup", {
              name,
              release,
              modelId,
              prompt,
              seed,
              taskIds: tasks.map((task) => task.id),
            })
          ).id,
          teamId: api.teamId,
          modelProjectId: null,
          name: name.trim(),
          ...(scope ? { project: scope } : {}),
          taskset: release,
          policy: {
            kind: "hosted_chat",
            ...(localRuntime ? { localRuntime } : {}),
            modelId,
            maxOutputTokens: outputTokens,
            temperature: draft.temperature ?? 0,
            topP: draft.topP ?? 1,
            ...(sources.harnessSource ? { harness: sources.harnessSource } : {}),
            ...(prompt.trim() ? { messages: [{ role: "system", content: prompt }] } : {}),
          },
          population: members,
        };
      }
      const submission = {
        request,
        maximumCostUsd: budget,
        graders: canonicalGraders,
        ...(existing ? { sourceExperimentId: existing.id } : {}),
      };
      const operation = await operationForSetup("run", trainedVersion ? {
        ...submission, benchmarkId: setup.initialExperiment?.id, versionHash: trainedVersion.contentHash,
      } : submission);
      const configuration = RunExperimentSchema.parse({
        ...submission,
        operationId: operation.id,
        request: { ...request, operationId: operation.id },
      });
      preparedRunOperation.current = operation;
      return configuration;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  async function review() {
    if (active.current || reviewing) return;
    if (hostedVersionDraft) {
      setError(null);
      setReviewed(reviewKey);
      return;
    }
    setReviewing(true);
    try {
      const key = reviewKey,
        configuration = await prepareConfiguration();
      let benchmarkRevision: number | undefined;
      if (trainedVersion && onSaveDraft) {
        const release = configuration.request.taskset;
        const taskIds = [...new Set(configuration.request.population.map(member => member.taskId))];
        const snapshot = snapshotDraft(canonicalGraders, { release, mode: "subset", ids: taskIds });
        if (retainedBenchmark && canonicalJson(retainedBenchmark.draft) === canonicalJson(snapshot)) {
          benchmarkRevision = retainedBenchmark.revision;
          setup.acceptSaved(retainedBenchmark.draft);
        } else {
          const saved = ChatContextSelectionSchema.parse(await onSaveDraft(snapshot));
          if (!saved.localDraft || !saved.draftRevision) throw new Error("Save the exact local Benchmark revision before review.");
          benchmarkRevision = saved.draftRevision;
        }
        setup.setDraft(previous => previous === draft ? snapshot.evaluationForm!.form : previous);
        setup.selectSubset(release, taskIds);
      }
      setReviewConfiguration({ key, configuration, benchmarkRevision });
      setReviewed(key);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setReviewing(false);
    }
  }
  async function run() {
    if (trainedVersion || active.current || reviewConfiguration?.key !== reviewKey) return;
    active.current = true;
    setBusy(true);
    setError(null);
    try {
      const configuration = reviewConfiguration.configuration,
        request = configuration.request;
      const operation = preparedRunOperation.current;
      if (!operation || operation.id !== configuration.operationId)
        throw new Error("The reviewed operation changed. Review this setup again.");
      const id = dispatch
        ? (await dispatch(configuration, operation.id)).id
        : api.location === "local"
          ? LocalExperimentRecordSchema.parse(
              await api.local(
                "runFromRelease",
                LocalExperimentRunFromReleaseSchema.parse({
                  configuration,
                  ...(existing?.packageHash &&
                  existing.request.taskset.contentHash === request.taskset.contentHash
                    ? { expectedPackageHash: existing.packageHash }
                    : {}),
                }),
              ),
            ).id
          : (await api.request<ExperimentRunDetails>("run", configuration)).summary.id;
      await operation.acknowledge();
      guard.allowNextNavigation();
      setup.close();
      onSaved({ id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const reviewKey = JSON.stringify({
    // The canonical selection below already covers the active Dataset's graders.
    draft: { ...draft, graderChoices: undefined },
    versionHash: trainedVersion?.contentHash ?? null,
    baselineVersionHash: benchmarkBaseline?.versionHash ?? null,
    graders: canonicalGraders,
    project: api.projectId,
    location: api.location,
    population: selectedTasks.map((task) => task.id),
  });
  const reviewCount = selectedTasks.length;
  let reviewIssue: string | null = null;
  try {
    if (!name.trim()) throw new Error("Name this Benchmark before reviewing.");
    if (!release || !population.data || population.isFetching || population.error)
      throw new Error("Choose an exact Dataset version and wait for its complete task population.");
    if (!sourceReady || sourceUnavailable)
      throw new Error(sourceUnavailable ?? "Wait for the authorized source choices.");
    if (trainedVersion && ((!hostedVersionDraft && (!bindBenchmark || !onSaveDraft)) ||
      api.location !== "hosted" || trainedVersion.teamId !== api.teamId || draft.mode !== "model"))
      throw new Error("Open the saved version's workspace and choose managed model evaluation.");
    if (needsFrozenSelection)
      throw new Error(frozenTasks.length
        ? "Select only frozen holdout tasks to review this saved Model version."
        : "Choose a released Dataset with frozen holdout tasks to review this saved Model version.");
    if (!trainedVersion && !localRuntime && !availableModels?.some((model) => model.id === modelId))
      throw new Error("Choose a model from the authorized current catalog.");
    if (!Number.isFinite(budget) || budget <= 0 || budget > 10_000)
      throw new Error("Set a total Benchmark budget greater than zero and at most $10,000.");
    if (graderConflict || !canonicalGraders.length || canonicalGraders.length > 100)
      throw new Error(graderConflict ?? "Select between one and 100 released graders.");
    const taskIds = selectedTasks.map((task) => task.id);
    if (!taskIds.length) throw new Error("Select at least one Dataset task.");
    if (profileMode) {
      if (
        sources.profile &&
        (taskIds.length !== sources.profile.taskIds.length ||
          sources.profile.taskIds.some((id) => !taskIds.includes(id)))
      )
        throw new Error(
          "This released Profile check evaluates exactly its declared task and seed set. Restore that selection before reviewing.",
        );
    } else {
      if (!Number.isInteger(outputTokens) || outputTokens < 1 || outputTokens > 4096)
        throw new Error("Set maximum output tokens between one and 4096.");
      const temperature = draft.temperature ?? 0,
        topP = draft.topP ?? 1;
      if (
        draft.temperature === null ||
        draft.topP === null ||
        !Number.isFinite(temperature) ||
        temperature < 0 ||
        temperature > 2 ||
        !Number.isFinite(topP) ||
        topP <= 0 ||
        topP > 1
      )
        throw new Error("Use valid sampling settings in Advanced.");
      if ((temperature !== 0 || topP !== 1) && !supportsSampling)
        throw new Error("Clear unsupported sampling overrides in Advanced.");
      if (draft.mode === "model_harness" && prompt.trim())
        throw new Error(
          "Released Harness instructions are immutable. Clear additional instructions in Advanced.",
        );
      experimentPopulation({
        existing,
        release,
        taskIds,
        seedText: seed,
        createReceiptId: (taskId, environmentSeed) => `${taskId}:${environmentSeed}`,
      });
    }
  } catch (cause) {
    reviewIssue = cause instanceof Error ? cause.message : String(cause);
  }
  function snapshotDraft(graders: typeof canonicalGraders, selection = setup.selection) {
    return ExperimentDraftSchema.parse({
      schemaVersion: "openpond.experimentDraft.v1",
      id: setup.initialExperiment?.id,
      operationType: "evaluate",
      name: name.trim() || "Evaluation",
      ...(setup.startingModel ? { startingModel: setup.startingModel } : {}),
      ...(benchmarkBaseline ? { benchmarkBaseline } : {}),
      evaluationForm: {
        form: { ...draft, ...(release ? { graderChoices: { ...draft.graderChoices, [release.contentHash]: graders } } : {}) },
        selection,
        source: existing,
        executionLocation: api.location,
      },
    });
  }
  async function saveDraft() {
    if (!onSaveDraft || !setup.initialExperiment || active.current) return;
    active.current = true;
    setBusy(true);
    setSavingDraft(true);
    setError(null);
    try {
      const saved = snapshotDraft(trainedVersion ? canonicalGraders : graders);
      // Resolve implicit default graders into the saved authoring snapshot.
      // Later edits remain dirty even if this response arrives after them.
      setup.setDraft((previous) => (previous === draft ? saved.evaluationForm!.form : previous));
      await onSaveDraft(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      active.current = false;
      setBusy(false);
      setSavingDraft(false);
    }
  }
  return (
    <WorkspacePanel
      label="Benchmark setup"
      action="experiment"
      visible={setup.operationType === "evaluate"}
      onRequestClose={() =>
        void guard.requestLeave(() => {
          setup.close();
          onClose?.();
        })
      }
    >
      <header>
        <h2>{trainedVersion ? "Benchmark saved Model version" : existing ? "Run another Benchmark" : "Run Benchmark"}</h2>
        {onClose ? (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void guard.requestLeave(() => {
                setup.close();
                onClose();
              })
            }
          >
            Close setup
          </button>
        ) : null}
      </header>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (reviewIssue) {
            setError(reviewIssue);
            return;
          }
          if (reviewed === reviewKey && !trainedVersion) void run();
          else void review();
        }}
      >
        <EvaluationCard title="Model and budget">
          {runTarget && originalVersion ? hostedVersionDraft ? <dl className="training-context-facts">
            <dt>{benchmarkBaseline ? "Candidate version" : "Saved version"}</dt>
            <dd>{originalVersion.label}<br /><code className="saved-model-version-reference">{originalVersion.version.contentHash}</code></dd>
            {benchmarkBaseline ? <>
              <dt>Baseline version</dt>
              <dd><code className="saved-model-version-reference">{benchmarkBaseline.versionHash}</code></dd>
            </> : null}
          </dl>
            : <BenchmarkVersionChoice api={api} original={originalVersion} selected={runTarget}
            disabled={busy} onSelect={setSelectedVersion} versions={comparisonVersions} /> : <label>
            Model
            <DropdownSelect
              label="Model"
              value={modelId}
              disabled={Boolean(localRuntime)}
              searchable
              floating
              options={[
                { value: "", label: "Choose model" },
                ...(modelId && !availableModels?.some((model) => model.id === modelId)
                  ? [
                      {
                        value: modelId,
                        label: modelDisplayLabel(
                          sampling.data?.models.find((model) => model.id === modelId)?.name ??
                            modelId,
                        ),
                        disabled: true,
                      },
                    ]
                  : []),
                ...(availableModels ?? []).map((model) => ({
                  value: model.id,
                  label: modelDisplayLabel(model.name),
                })),
              ]}
              onChange={(value) => patch({ modelId: value, localRuntime: undefined })}
            />
          </label>}
          {!trainedVersion && !localRuntime && localDataset && sampling.isSuccess && !sampling.data.models.length ? (
            <p role="status">
              No models are available for this account. Choose a configured local provider below.
            </p>
          ) : !trainedVersion && !localRuntime &&
            !localDataset &&
            models.isSuccess &&
            (!models.data.available || !models.data.models.length) ? (
            <p role="status">
              {models.data.unavailableReason ??
                "No models are available for this Dataset and account."}
            </p>
          ) : null}
          <ExperimentTypeControl disabled={busy} />
          <label>
            {trainedVersion ? "Budget per version run ($)" : "Whole execution budget ($)"}
            <input
              type="number"
              min="0.000001"
              max="10000"
              step="0.000001"
              value={draft.budget ?? ""}
              disabled={busy}
              onChange={(event) =>
                patch({ budget: event.target.value === "" ? null : event.target.valueAsNumber })
              }
              required
            />
          </label>
        </EvaluationCard>
        <EvaluationCard title="Dataset">
          <ReleasedDatasetPicker
            api={api}
            value={release}
            onChange={setup.changeRelease}
            disabled={busy}
            localChoices={sources.local.data?.profiles.filter(
              (choice) =>
                !api.projectId ||
                project?.content.resources.some(
                  (resource) =>
                    resource.kind === "dataset" &&
                    resource.release?.id === choice.taskset.id &&
                    resource.release.contentHash === choice.taskset.contentHash,
                ),
            )}
            localLoading={!sourceReady}
          />
          <button
            type="button"
            className="training-text-button"
            disabled={busy}
            onClick={() => {
              guard.allowNextNavigation();
              navigate({
                ...route,
                page: "datasets",
                resourceId: null,
                datasetKind: undefined,
                detailTab: "tasks",
                revision: undefined,
                contentHash: undefined,
                executionId: null,
                passId: null,
                after: null,
                query: "",
              });
            }}
          >
            Add Dataset
          </button>
          {population.data && release ? (
            <p>
              {setup.count(release, population.data.taskCount)} of {population.data.taskCount} tasks
              selected
              {setup.selection?.mode !== "subset" && !setup.selection?.ids.length
                ? " / All tasks in this release"
                : ""}{" "}
              <button
                type="button"
                className="training-text-button"
                disabled={(!summary.data && !localDataset) || busy}
                onClick={reviewTasks}
              >
                Review tasks
              </button>
              {bindBenchmark && frozenTasks.length > 0 ? (
                <button
                  type="button"
                  className="training-text-button"
                  disabled={busy || population.isFetching}
                  onClick={() => {
                    const tasks = selectedFrozenTasks.length ? selectedFrozenTasks : frozenTasks;
                    setup.selectSubset(release, tasks.map((task) => task.id));
                  }}
                >
                  {selectedFrozenTasks.length ? "Keep selected frozen tasks" : "Select frozen holdout tasks"}
                </button>
              ) : null}
            </p>
          ) : null}
        </EvaluationCard>
        {population.data ? (
          <EvaluationCard title="Evaluation">
            <DatasetSetupGraders
              graders={population.data.graders}
              onOpenGrader={(id) => {
                guard.allowNextNavigation();
                navigate({
                  ...route,
                  page: "graders",
                  resourceId: id,
                  datasetKind: undefined,
                  revision: undefined,
                  contentHash: undefined,
                  detailTab: "overview",
                  executionId: null,
                  passId: null,
                  after: null,
                });
              }}
              selected={graders}
              onChange={(value) => {
                if (release)
                  patch({
                    graderChoices: {
                      ...draft.graderChoices,
                      [release.contentHash]: value,
                    },
                  });
              }}
            />
          </EvaluationCard>
        ) : null}
        <ExperimentAdvancedSettings
          draft={draft}
          patch={patch}
          supportsSampling={supportsSampling}
          profileSeeds={sources.profile?.seeds}
        >
          {api.location === "local" && draft.mode === "model" ? (
            <LocalInferenceChoice
              api={api}
              policy={{
                kind: "hosted_chat",
                modelId,
                maxOutputTokens: outputTokens,
                temperature: draft.temperature ?? 0,
                topP: draft.topP ?? 1,
                ...(localRuntime ? { localRuntime } : {}),
              }}
              onChange={(policy) => {
                if (policy.kind === "hosted_chat")
                  patch({
                    modelId: policy.modelId,
                    outputTokens: policy.maxOutputTokens,
                    localRuntime: policy.localRuntime,
                  });
              }}
            />
          ) : null}
          {api.location === "local" && draft.mode === "model" ? (
            <ClaudeCodeChoice
              api={api}
              policy={{
                kind: "hosted_chat",
                modelId,
                maxOutputTokens: outputTokens,
                temperature: draft.temperature ?? 0,
                topP: draft.topP ?? 1,
                ...(localRuntime ? { localRuntime } : {}),
              }}
              onChange={(policy) => {
                if (policy.kind === "hosted_chat")
                  patch({
                    modelId: policy.modelId,
                    outputTokens: policy.maxOutputTokens,
                    localRuntime: policy.localRuntime,
                    temperature: policy.temperature,
                    topP: policy.topP,
                  });
              }}
            />
          ) : null}
          {api.actorId && !dispatch && !localRuntime && !trainedVersion ? (
            <TrainedVersionExperimentControl
              connection={api.connection}
              teamId={api.teamId}
              actorId={api.actorId}
              projectId={api.projectId}
              configuration={
                reviewConfiguration?.key === reviewKey ? reviewConfiguration.configuration : null
              }
              retainOperation={api.operation}
              onBusyChange={setBusy}
              onStarted={(id) => {
                guard.allowNextNavigation();
                setup.close();
                navigate({
                  ...route,
                  page: "experiments",
                  resourceId: id,
                  detailTab: "overview",
                  executionLocation: "hosted",
                  executionKind: undefined,
                  passId: null,
                  after: null,
                  query: "",
                  revision: undefined,
                  contentHash: undefined,
                  datasetKind: undefined,
                });
              }}
            />
          ) : null}
          {!trainedVersion && <ExperimentSourceControls api={api} draft={draft} patch={patch} sources={sources} />}
          <EvaluationCard title="Benchmark">
            <label>
              Name
              <input
                value={name}
                onChange={(event) => patch({ name: event.target.value })}
                required
              />
            </label>
          </EvaluationCard>
        </ExperimentAdvancedSettings>
        {reviewed === reviewKey && !reviewIssue ? (
          <EvaluationCard title="Reviewed configuration">
            <p>
              {reviewCount} selected tasks /{" "}
              {runTarget?.label ?? (localDataset ? sampling.data?.models : models.data?.models)?.find(
                (model) => model.id === modelId,
              )?.name ??
                (modelId || "Choose model")}{" "}
              / ${budget} whole-run ceiling
            </p>
            <p>
              Graders:{" "}
              {canonicalGraders
                .map(
                  (selection) =>
                    population.data?.graders.find(
                      (grader) =>
                        grader.id === selection.id &&
                        grader.version === selection.version &&
                        grader.contentHash === selection.contentHash,
                    )?.name ?? "Grader name unavailable",
                )
                .join(", ") || "No graders selected"}
            </p>
            {!trainedVersion && <p>
              Start creates a new immutable Experiment after server admission. The original remains
              unchanged.
            </p>}
          </EvaluationCard>
        ) : null}
        <p>
          {api.location === "local"
            ? "Local execution on this Desktop. Dataset bytes and private grading remain in its server. "
            : ""}
          Review this Dataset version, selected tasks, target, graders, and whole Experiment budget
          before starting.
        </p>
        {graderConflict ? <ErrorToast error={graderConflict} /> : null}
        {error || population.error || models.error || sampling.error || summary.error ? (
          <ErrorToast
            error={
              error ??
              population.error?.message ??
              models.error?.message ??
              sampling.error?.message ??
              summary.error?.message
            }
          />
        ) : null}
        {!trainedVersion && <ReviewedExperimentScheduleControl
          api={api}
          configuration={
            reviewConfiguration?.key === reviewKey ? reviewConfiguration.configuration : null
          }
        />}
        {hostedVersionDraft && <p>Open the local Benchmark setup to prepare runs.</p>}
        {trainedVersion && api.actorId && !dispatch && !hostedVersionDraft && (
          <TrainedVersionExperimentControl
            connection={api.connection} teamId={api.teamId} actorId={api.actorId} projectId={api.projectId}
            configuration={reviewConfiguration?.key === reviewKey ? reviewConfiguration.configuration : null}
            version={trainedVersion} retainOperation={api.operation} onBusyChange={setBusy}
            benchmarkId={setup.initialExperiment?.id}
            benchmarkRevision={reviewConfiguration?.key === reviewKey ? reviewConfiguration.benchmarkRevision
              : retainedBenchmark?.draft.evaluationForm ? retainedBenchmark.revision : undefined}
            bindBenchmark={bindBenchmark} recoverBenchmark={recoverBenchmark}
            onStarted={(id) => { guard.allowNextNavigation(); setup.close(); onSaved({ id }); }}
          />
        )}
        {onSaveDraft ? (
          <button
            className="training-button secondary"
            type="button"
            disabled={busy}
            onClick={() => void saveDraft()}
          >
            {savingDraft ? "Saving draft…" : "Save draft"}
          </button>
        ) : null}
        <button className="training-button" type="submit" disabled={busy || Boolean(trainedVersion && reviewed === reviewKey)}>
          {trainedVersion
            ? reviewing ? "Reviewing Benchmark…" : reviewed === reviewKey ? "Review complete" : "Review Benchmark"
            : busy && !savingDraft
            ? reviewed === reviewKey
              ? "Starting Benchmark…"
              : "Reviewing Benchmark…"
            : reviewed === reviewKey
              ? "Start Benchmark"
              : "Review Benchmark"}
        </button>
      </form>
      {guard.dialog}
    </WorkspacePanel>
  );
}
