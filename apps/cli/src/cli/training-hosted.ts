import { weightSpaceHostedActions } from "./training-hosted-weight-space";
import { hostedCliFetch } from "./common/hosted-cli-fetch";
import { alphaEditHostedActions } from "./training-hosted-alphaedit";
import { neuronTrainingHostedActions } from "./training-hosted-neuron-training";
import { engramHostedActions } from "./training-hosted-engram";
import { decisionHostedActions } from "./training-hosted-decision";
import { steeringHostedActions } from "./training-hosted-steering";
import { attachHostedTrainingToChat, readHostedChatProject } from "./training-chat-attachment";
import { readFile } from "node:fs/promises";
import { hostedTrainingAccount } from "./hosted-training-account";
import { createTrainingClient, OpenPondTrainingApiError, parseAndVerifyTrainingJobSubmission, parseAndVerifyTrainingPreparationReceipt, TrainingPreparationRequestSchema, type TrainingInputArtifactUpload, type TrainingEstimateReview } from "openpond-sdk/training";
import { defaultHostedBenchmarkProject, hostedProjectDestination } from "./hosted-project-destination";
import { projectSubmissionReceipts, readProjectSubmissionFile, retainedProjectSubmissionDestination } from "./project-submission-receipt";
import { createModelProjectsClient, HostedModelProjectSyncSchema } from "openpond-sdk/model-projects";
import { OpenPondCorrectionMetricsClient, OpenPondLearningClient } from "openpond-sdk/learning";
import { optionString, parseBooleanOption, parseIntegerOption } from "./common/options";
import { cancelHostedTrainingJob, parseHostedWatchOptions, stopHostedTrainingJobAfterGroup, watchHostedTrainingJob } from "./training-hosted-lifecycle";
import { printTrainingEstimate } from "./training-estimate-output";

type Options = Record<string, string | boolean>;
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));

/** Hosted operations use the public SDK and account credential store directly.
 * They never start or depend on the local app server. App-scoped chat invocations
 * additionally attempt a recoverable attachment after successful operations. */
export async function runHostedTrainingCommand(options: Options, rest: string[]): Promise<void> {
  const action = rest[0], target = rest[1];
  const watchOptions = action === "hosted-watch" ? parseHostedWatchOptions(options) : null;
  // The synchronous typed scorer admits up to 300s of work; allow its bounded
  // response to arrive without changing the request's worker/spend authority.
  const maximumRequestMs = action === "hosted-score-decision" ? 330_000 : 180_000;
  const requestBound = { deadlineAt: watchOptions?.deadlineAt ?? null };
  const { context, baseUrl, teamId, headers } = await hostedTrainingAccount(options);
  const request: typeof fetch = (url, init) => {
    const remaining = requestBound.deadlineAt === null ? Infinity : requestBound.deadlineAt - Date.now();
    if (remaining <= 0) throw new DOMException("Hosted watch deadline reached", "TimeoutError");
    const timeout = AbortSignal.timeout(Math.max(1, Math.min(watchOptions ? 10_000 : maximumRequestMs, remaining)));
    return hostedCliFetch(url, {
      ...init, redirect: "error", signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    });
  };
  const client = createTrainingClient({ baseUrl, headers, fetch: request });
  const chatSummary = parseBooleanOption(options.chatSummary) || undefined;
  const chatScope = { teamId, apiOrigin: new URL(baseUrl).origin, chatSummary };
  const attach = (jobId: string) => attachHostedTrainingToChat({ ...chatScope, jobId });
  const attachOperation = (operationId: string) => attachHostedTrainingToChat({ ...chatScope, operationId });
  const attachModel = (modelProjectId:string)=>attachHostedTrainingToChat({modelProjectId,teamId,apiOrigin:new URL(baseUrl).origin});
  const printAttached = async (value:unknown,jobId:string) => { print(value); await attach(jobId); };
  const readInput = async () => {
    if (!target) throw new Error(`${action} requires an input JSON file.`);
    const bytes = await readFile(target);
    if (bytes.byteLength > 64 * 1024 * 1024) throw new Error("Hosted training input exceeds 64 MiB.");
    return JSON.parse(bytes.toString("utf8"));
  };
  const readPreparationInput = async () => {
    const raw = await readInput();
    const { TrainingExperimentSetupReceiptSchema, parseAndVerifyTrainingExperimentSetupReceipt } = await import("openpond-sdk/training");
    const receipt = TrainingExperimentSetupReceiptSchema.safeParse(raw).success
      ? (await parseAndVerifyTrainingExperimentSetupReceipt(raw)).preparation
      : await parseAndVerifyTrainingPreparationReceipt(raw);
    if (receipt.plan.request.teamId !== teamId) throw new Error("Preparation belongs to a different workspace.");
    return receipt;
  };
  const readNativeInspection = async (jobId: string): Promise<unknown> => {
    const response = await request(new URL(`/v1/managed-rl/jobs/${encodeURIComponent(jobId)}`, baseUrl), { headers });
    if (!response.ok) throw new OpenPondTrainingApiError(response.status, {
      schemaVersion: "openpond.trainingApiError.v2", code: "inspection_failed",
      message: `Hosted job inspection failed (${response.status}).`,
      retryable: response.status === 429 || response.status >= 500, requestId: null, details: {},
    });
    return response.json();
  };
  if (rest.length > 2) throw new Error(`${action} accepts at most one identifier or input file.`);
  if (action === "hosted-import-adapter") {
    const { importHostedAdapter } = await import("./training-hosted-adapter-import");
    print(await importHostedAdapter({ raw: await readInput(), confirmed: parseBooleanOption(options.yes),
      baseUrl, token: context.token, teamId, headers, request }));
    return;
  }
  if (["hosted-callable-models", "hosted-serving-pools", "hosted-base-serving-prepare", "hosted-serving-pool-retire"].includes(action ?? "")) {
    print(await (await import("./training-hosted-serving")).runHostedServingCommand({
      action: action!, target, baseUrl, headers, request, readInput,
      confirmed: parseBooleanOption(options.yes),
    })); return;
  }
  if(action && weightSpaceHostedActions.has(action)){
    const result = await (await import("./training-hosted-weight-space")).runHostedWeightSpaceCommand({action,target,teamId,options,client,readInput});
    print(result);
    const id = result && typeof result === "object" && "execution" in result ? (result.execution as {id:string}).id
      : action === "hosted-weight-space-session" && target ? target : null;
    if (id) await attachHostedTrainingToChat({id,teamId,apiOrigin:new URL(baseUrl).origin});
    return;
  }
  if (action && alphaEditHostedActions.has(action)) {
    const { runHostedAlphaEditCommand } = await import("./training-hosted-alphaedit");
    print(await runHostedAlphaEditCommand({ action, target, teamId, options, client, readInput })); return;
  }
  if (action && neuronTrainingHostedActions.has(action)) {
    const { runHostedNeuronTrainingCommand } = await import("./training-hosted-neuron-training");
    print(await runHostedNeuronTrainingCommand({ action, target, teamId, options, client, readInput })); return;
  }
  if (action && engramHostedActions.has(action)) {
    const { runHostedEngramCommand } = await import("./training-hosted-engram");
    print(await runHostedEngramCommand({ action, target, teamId, options, client, readInput })); return;
  }
  if (action && decisionHostedActions.has(action)) {
    const { runHostedDecisionCommand } = await import("./training-hosted-decision");
    print(await runHostedDecisionCommand({ action, target, teamId, options, client, readInput })); return;
  }
  if (action && steeringHostedActions.has(action)) {
    const { runHostedSteeringCommand } = await import("./training-hosted-steering");
    print(await runHostedSteeringCommand({ action, target, teamId, options, client, readInput })); return;
  }
  if (action === "hosted-evaluate-checkpoint") {
    if (!parseBooleanOption(options.yes)) throw new Error("Paid checkpoint evaluation requires --yes.");
    const input = (await import("./training-hosted-checkpoint-evaluation")).parseCheckpointEvaluationRequest(await readInput());
    const jsonHeaders = new Headers(headers);
    jsonHeaders.set("content-type", "application/json");
    const response = await request(new URL("/v1/managed-rl/serving-soaks", baseUrl), {
      method: "POST", headers: jsonHeaders, body: JSON.stringify(input),
    });
    const value: unknown = await response.json();
    if (!response.ok) {
      const code = value && typeof value === "object" && "error" in value ? String(value.error) : "checkpoint_evaluation_failed";
      throw new Error(`Checkpoint evaluation failed (${response.status}): ${code}. Reconcile hosted-jobs before retrying the same immutable request.`);
    }
    const result = (await import("./training-hosted-checkpoint-evaluation")).parseCheckpointEvaluationResponse(value, input);
    await printAttached(result, result.job.id); return;
  }
  if (action === "hosted-provider" || action === "hosted-quotes") {
    if (target) throw new Error(`${action} does not accept an identifier.`);
    const path = action === "hosted-provider" ? "/v1/managed-rl/provider-inventory" : "/v1/managed-rl/quotes";
    const response = await request(new URL(path, baseUrl), { headers });
    const value: unknown = await response.json();
    if (!response.ok) throw new Error(`Hosted capacity read failed (${response.status}).`);
    print(value); return;
  }
  if (action === "hosted-hardware") {
    if (target) throw new Error("hosted-hardware does not accept an identifier; use --worker-id or --job-id.");
    print(await client.hardwareObservations({ teamId,
      workerId: optionString(options, "workerId") || undefined, jobId: optionString(options, "jobId") || undefined,
      cursor: optionString(options, "cursor") || undefined,
      limit: options.limit === undefined ? undefined : parseIntegerOption(options.limit, "limit"),
    })); return;
  }
  if (action === "hosted-workers" || action === "hosted-worker" || action?.startsWith("hosted-worker-")) {
    print(await (await import("./training-hosted-workers")).runHostedWorkerCommand({
      action, target, baseUrl, headers, request, readInput,
      confirmed: parseBooleanOption(options.yes),
    })); return;
  }
  if (action === "hosted-tasksets") {
    const { OpenPondTasksetCatalogClient } = await import("openpond-sdk/taskset-catalog");
    const catalog = new OpenPondTasksetCatalogClient({ baseUrl, apiKey: context.token, teamId, fetch: request });
    const cursor = optionString(options, "cursor"), projectId = optionString(options, "projectId"), search = optionString(options, "search");
    const limit = options.limit === undefined ? undefined : parseIntegerOption(options.limit, "limit");
    print(target ? await catalog.get(target) : await catalog.list({
      ...(cursor ? { afterId: cursor } : {}), ...(projectId ? { projectId } : {}),
      ...(search ? { search } : {}), ...(limit === undefined ? {} : { limit }),
    })); return;
  }
  if (action === "hosted-models") {
    print(await createModelProjectsClient({ baseUrl, headers, fetch: request }).list()); return;
  }
  if (action === "hosted-model-candidates") {
    if (target) throw new Error("hosted-model-candidates does not accept an identifier.");
    print(await createModelProjectsClient({ baseUrl, headers, fetch: request }).configurationCandidates()); return;
  }
  if (action === "hosted-model") {
    if (!target) throw new Error("hosted-model requires a Model Project ID.");
    print(await createModelProjectsClient({ baseUrl, headers, fetch: request }).get(target)); return;
  }
  if (action === "hosted-bind-model-run") {
    const { ModelRunBindingRequestSchema } = await import("openpond-sdk/model-projects");
    const input = ModelRunBindingRequestSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("The Model association belongs to another workspace.");
    print(await createModelProjectsClient({ baseUrl, headers, fetch: request }).bindNativeRun(input)); return;
  }
  if (action === "hosted-model-runs") {
    if (!target) throw new Error("Supply a Model ID.");
    print(await createModelProjectsClient({ baseUrl, headers, fetch: request }).nativeRuns(target, { teamId,
      ...(options.limit === undefined ? {} : { limit: parseIntegerOption(options.limit, "limit") }),
      ...(optionString(options, "cursor") ? { cursor: optionString(options, "cursor") } : {}),
    })); return;
  }
  if (action === "hosted-corrections" || action === "hosted-learning-inspect") {
    if (!target) throw new Error(`${action} requires a hosted Model Project ID.`);
    const { project } = await createModelProjectsClient({ baseUrl, headers, fetch: request }).get(target);
    print(await (await import("./training-hosted-learning")).inspectHostedLearning({
      action, options, teamId, model: project,
      learning: new OpenPondLearningClient({ baseUrl, apiKey: context.token, scope: teamId, fetch: request }),
      corrections: new OpenPondCorrectionMetricsClient({ baseUrl, apiKey: context.token, fetch: request }),
    })); return;
  }
  if (action === "hosted-sync-model") {
    if (!target) throw new Error("hosted-sync-model requires an input JSON file.");
    const { value, source } = await readProjectSubmissionFile(target, 512 * 1024);
    const input = HostedModelProjectSyncSchema.parse(value);
    const projectId = await hostedProjectDestination({ baseUrl, teamId, file: target, explicit: optionString(options, "projectId") });
    const receipt = projectSubmissionReceipts({ baseUrl, teamId, apiKey: context.token, fetch: request })({
      operation: "model-sync", operationId: `${input.portableProjectId}:${input.sourceRevision}`, request: input, source, projectId,
    });
    const result = await createModelProjectsClient({ baseUrl, headers, fetch: receipt.fetch }).upsert(input);
    if (result.teamId !== teamId || result.portableProjectId !== input.portableProjectId || result.sourceRevision !== input.sourceRevision)
      throw new Error("Hosted Model receipt differs from the submitted workspace, Model or source revision.");
    await receipt.verify([{ kind: "model", id: result.id, revision: result.revision, contentHash: result.etag, status: "saved" }]);
    print(result); await attachModel(result.id); return;
  }
  if (action === "hosted-publish-taskset") {
    if (!target) throw new Error("hosted-publish-taskset requires an input JSON file.");
    const { OpenPondTasksetPackageClient, TasksetPackagePublicationSchema, MAX_TASKSET_PACKAGE_BYTES } = await import("openpond-sdk/taskset-packages");
    const { value, source } = await readProjectSubmissionFile(target, MAX_TASKSET_PACKAGE_BYTES);
    const input = TasksetPackagePublicationSchema.parse(value);
    const projectId = await hostedProjectDestination({ baseUrl, teamId, file: target, explicit: optionString(options, "projectId") });
    const receipt = projectSubmissionReceipts({ baseUrl, teamId, apiKey: context.token, fetch: request })({
      operation: "taskset-package-publish", operationId: input.operationId, request: input, source, projectId,
    });
    const result = await new OpenPondTasksetPackageClient({ baseUrl, apiKey: context.token, teamId, fetch: receipt.fetch }).publish(input);
    const datasets = [result, ...(result.evaluation && result.evaluation.hostedTasksetId !== result.hostedTasksetId ? [result.evaluation] : [])];
    await receipt.verify(datasets.map(dataset => ({ kind: "dataset", id: dataset.hostedTasksetId,
      revision: dataset.taskset.revision, contentHash: dataset.packageHash, status: "published" })));
    print(result); await attachModel(result.project?.id ?? result.modelProjectId); return;
  }
  if (action === "hosted-capabilities") { print(await client.capabilities()); return; }
  if (action === "hosted-modification-capabilities") {
    const { ModelModificationCapabilitiesQuerySchema } = await import("openpond-sdk/training");
    const query = ModelModificationCapabilitiesQuerySchema.parse(await readInput());
    if (query.teamId !== teamId) throw new Error("Choose this workspace's model capability query.");
    print(await client.modificationCapabilities(query)); return;
  }
  if (action === "hosted-review-dataset") {
    const { DatasetTrainingReviewRequestSchema } = await import("openpond-sdk/training");
    const input = DatasetTrainingReviewRequestSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("Choose this workspace's Dataset review request.");
    print(await client.reviewDataset(input)); return;
  }
  if (action === "hosted-funding" || action === "hosted-funding-handoff") {
    const { TrainingFundingRequestSchema, TrainingFundingHandoffRequestSchema } = await import("openpond-sdk/training");
    const raw = await readInput();
    if (action === "hosted-funding") {
      const input = TrainingFundingRequestSchema.parse(raw);
      if (input.teamId !== teamId) throw new Error("Choose this workspace's funding request.");
      print(await client.funding(input));
    } else {
      const input = TrainingFundingHandoffRequestSchema.parse(raw);
      if (input.teamId !== teamId) throw new Error("Choose this workspace's funding request.");
      print(await client.fundingHandoff(input));
    }
    return;
  }
  if (action === "hosted-gpu-catalog") {
    const { TrainingGpuCatalogQuerySchema } = await import("openpond-sdk/training");
    const query = target ? TrainingGpuCatalogQuerySchema.parse(await readInput()) : undefined;
    if (query && query.teamId !== teamId) throw new Error("Choose this workspace's GPU query.");
    print(await client.gpuCatalog(query)); return;
  }
  if (action === "hosted-hardware-catalog") { print(await client.hardwareCatalog()); return; }
  if (action === "hosted-start-model") {
    if (!target) throw new Error("training start requires a saved hosted Model Project ID.");
    const result = await (await import("./training-model-start")).startHostedModel({
      options, modelId: target, teamId, client,
      models: createModelProjectsClient({ baseUrl, headers, fetch: request }),
      learning: new OpenPondLearningClient({ baseUrl, apiKey: context.token, scope: teamId, fetch: request }),
    });
    print(result);
    await attachOperation(result.operation.id);
    if (result.operation.jobId) await attach(result.operation.jobId);
    if (result.operation.jobId && !parseBooleanOption(options.detach)) {
      await watchHostedTrainingJob({ client, jobId: result.operation.jobId, teamId,
        options: parseHostedWatchOptions(options), print, requestBound, readNativeInspection });
    }
    return;
  }
  if (action === "hosted-estimate-model") {
    if (!target) throw new Error("training estimate requires a hosted Model Project ID.");
    const { project } = await createModelProjectsClient({ baseUrl, headers, fetch: request }).get(target);
    const batchId = optionString(options, "batchId");
    const batch = batchId ? await new OpenPondLearningClient({ baseUrl, apiKey: context.token, scope: teamId, fetch: request }).get("batch", batchId) : null;
    const { trainingGpuChoice } = await import("./training-model-start");
    const gpuSelection = trainingGpuChoice(options) ?? project.trainingSetup.managedGpuSelection;
    printTrainingEstimate(await client.estimate({
      schemaVersion: "openpond.trainingEstimateRequest.v1", teamId,
      source: { kind: "configuration", id: project.id, expectedRevision: project.revision, expectedEtag: project.etag,
        batch: batch ? { id: batch.id, revision: batch.revision, contentHash: batch.contentHash } : null },
      ...(gpuSelection ? { gpuSelection } : {}),
    }), parseBooleanOption(options.json));
    return;
  }
  if (action === "hosted-estimate") {
    const { TrainingEstimateRequestSchema } = await import("openpond-sdk/training");
    const input = TrainingEstimateRequestSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("Estimate input belongs to a different workspace.");
    printTrainingEstimate(await client.estimate(input), parseBooleanOption(options.json));
    return;
  }
  if (action === "hosted-batches") {
    const learning = new OpenPondLearningClient({ baseUrl, apiKey: context.token, scope: teamId, fetch: request });
    print(await learning.list("batch", { limit: 100 })); return;
  }
  if (action === "hosted-drafts") {
    if (target) throw new Error("hosted-drafts accepts filters, not an identifier.");
    const cursor = optionString(options, "cursor"), projectId = optionString(options, "projectId"), search = optionString(options, "search");
    const limit = parseIntegerOption(options.limit, "--limit");
    print(await client.listExperimentDrafts(teamId, { archived: parseBooleanOption(options.archived),
      ...(cursor ? { cursor } : {}), ...(projectId ? { projectId } : {}), ...(search ? { search } : {}), ...(limit === undefined ? {} : { limit }) })); return;
  }
  if (action === "hosted-draft") {
    if (!target) throw new Error("hosted-draft requires a draft ID.");
    print(await client.getExperimentDraft(teamId, target)); return;
  }
  if (action === "hosted-save-draft") {
    if (!target) throw new Error("hosted-save-draft requires an input JSON file.");
    const { ExperimentDraftSaveSchema } = await import("openpond-sdk/training");
    const { value, source } = await readProjectSubmissionFile(target, 64 * 1024 * 1024);
    const input = ExperimentDraftSaveSchema.parse(value);
    if (input.teamId !== teamId) throw new Error("This draft belongs to another workspace.");
    const explicit = optionString(options, "projectId");
    if (explicit && input.projectId && explicit !== input.projectId)
      throw new Error("The requested Project differs from the draft destination.");
    const access = { baseUrl, teamId, apiKey: context.token, fetch: request };
    if (input.expectedRevision === 0) {
      input.projectId = await hostedProjectDestination({ baseUrl, teamId, file: target, explicit: explicit || input.projectId }) ?? null;
      if (!input.projectId && input.draft.operationType === "evaluate") {
        const retained = retainedProjectSubmissionDestination(access, "benchmark-save", input.operationId);
        input.projectId = retained === undefined ? await defaultHostedBenchmarkProject(access) : retained;
      }
    } else if (explicit) {
      input.projectId = explicit;
    }
    if (input.draft.operationType !== "evaluate") {
      print(await client.saveExperimentDraft(input)); return;
    }
    const receipt = projectSubmissionReceipts(access)({ operation: "benchmark-save", operationId: input.operationId,
      request: input, source, projectId: input.projectId ?? undefined });
    const saved = await client.saveExperimentDraft(input);
    await receipt.verify([{ kind: "benchmark", id: saved.record.id, revision: saved.record.revision,
      contentHash: saved.record.contentHash, status: "saved" }], async () => saved.record.projectId ?? undefined);
    print(saved); return;
  }
  if (action === "hosted-archive-draft") {
    const operationId = optionString(options, "operationId"), expectedRevision = parseIntegerOption(options.expectedRevision, "--expected-revision");
    if (!target || !operationId || expectedRevision === undefined) throw new Error("hosted-archive-draft requires an ID, --operation-id and --expected-revision.");
    print(await client.archiveExperimentDraft(target, { schemaVersion: "openpond.experimentDraftArchive.v1", teamId, operationId, expectedRevision })); return;
  }
  if (action === "hosted-executions") {
    if (target) throw new Error("hosted-executions accepts filters, not an identifier.");
    const cursor = optionString(options, "cursor"), projectId = optionString(options, "projectId");
    const datasetHash = optionString(options, "datasetHash"), search = optionString(options, "search");
    const limit = parseIntegerOption(options.limit, "--limit");
    print(await client.listExecutions(teamId, {
      ...(cursor ? { cursor } : {}), ...(projectId ? { projectId } : {}),
      ...(datasetHash ? { datasetHash } : {}), ...(search ? { search } : {}), ...(limit === undefined ? {} : { limit }),
    })); return;
  }
  if (action === "hosted-save-steering-model") { const {SteeringProfileSaveRequestSchema} = await import("openpond-sdk/training");
    const command = SteeringProfileSaveRequestSchema.parse(await readInput()); if (command.teamId !== teamId) throw new Error("Use this result's original workspace.");
    print(await client.saveModificationResultModel(command)); return; }
  if (action === "hosted-steering-profiles") { print(await client.listSteeringProfiles(teamId, {projectId: optionString(options, "projectId") || undefined, modelProjectId: optionString(options, "modelProjectId") || undefined, cursor: optionString(options, "cursor") || undefined,
    archived: parseBooleanOption(options.archived), limit: parseIntegerOption(options.limit, "--limit")})); return; }
  if (action === "hosted-steering-profile") { if (!target) throw new Error("Supply a profile ID."); print(await client.getSteeringProfile(teamId, target)); return; }
  if (action === "hosted-archive-steering-profile") { const command = await readInput(); print(await client.archiveSteeringProfile(command.id, command.request)); return; }
  if (action === "hosted-architecture") {
    const {ModelArchitectureRequestSchema,ArchitectureInventoryRequestSchema}=await import("openpond-sdk/training");
    const input=await readInput();
    if(input.teamId!==undefined && input.teamId!==teamId)throw new Error("Use the selected workspace.");
    print(input.subject ? await client.getArchitecture(ModelArchitectureRequestSchema.parse({...input,teamId}))
      : await client.listArchitectureOutputs(ArchitectureInventoryRequestSchema.parse({...input,teamId})));
    return;
  }
  if (action === "hosted-model-version") { if (!target) throw new Error("Supply a Model ID.");
    const versionHash = optionString(options, "versionHash");
    print(await client.modelVersion(target, {teamId, ...(versionHash ? {versionHash} : {})})); return; }
  if (action === "hosted-modification-executions") {
    if (target) throw new Error("hosted-modification-executions accepts filters, not an identifier.");
    const {ManagedModificationExecutionListQuerySchema} = await import("openpond-sdk/training");
    const raw: Record<string, unknown> = {};
    for (const key of ["id", "projectId", "method", "phase", "cursor"]) {
      const value = optionString(options, key); if (value) raw[key] = value;
    }
    const limit = parseIntegerOption(options.limit, "--limit");
    if (limit !== undefined) raw.limit = limit;
    print(await client.listModificationExecutions(teamId, ManagedModificationExecutionListQuerySchema.parse(raw))); return;
  }
  if (action === "hosted-modification-execution") {
    if (!target) throw new Error("hosted-modification-execution requires an execution ID.");
    print(await client.getModificationExecution(teamId, target)); return;
  }
  if (action === "hosted-compare-modification") {
    const { compareHostedModification, printHostedModificationComparison } = await import("./training-hosted-modification-comparison");
    const value = await compareHostedModification({ client, teamId, executionId: target ?? "",
      baselineId: optionString(options, "baseline"), candidateId: optionString(options, "candidate"),
      promptId: optionString(options, "prompt") || undefined });
    printHostedModificationComparison(value, parseBooleanOption(options.json)); return;
  }
  if (action === "hosted-compile-modification") {
    const { parseManagedModificationCompile } = await import("openpond-sdk/training");
    const input = parseManagedModificationCompile(await readInput());
    if (input.teamId !== teamId) throw new Error("Modification input belongs to a different workspace.");
    print(await client.compileModificationExecution(input)); return;
  }
  if (action === "hosted-prepare-modification") {
    const { ManagedModificationPrepareSchema } = await import("openpond-sdk/training");
    const input = ManagedModificationPrepareSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("Modification input belongs to a different workspace.");
    print(await client.prepareModificationExecution(input)); return;
  }
  if (action === "hosted-start-modification" || action === "hosted-cancel-modification") {
    const { ManagedModificationStartSchema, ManagedModificationCancelSchema } = await import("openpond-sdk/training");
    const starting = action === "hosted-start-modification";
    const input = starting ? ManagedModificationStartSchema.parse(await readInput()) : ManagedModificationCancelSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("Modification input belongs to a different workspace.");
    if (starting && !parseBooleanOption(options.yes)) throw new Error("Starting paid hosted modification requires --yes.");
    print(input.action === "start" ? await client.startModificationExecution(input) : await client.cancelModificationExecution(input)); return;
  }
  if(action==="hosted-operations") {print(await client.listOperations(teamId,{projectId:optionString(options,"projectId")??undefined,afterId:optionString(options,"cursor")??undefined,limit:parseIntegerOption(options.limit,"--limit")}));return;}
  if(action==="hosted-operation" || action==="hosted-find-operation") {if(!target)throw new Error(`${action} requires its original identifier.`);print(action==="hosted-operation"?await client.getOperation(teamId,target):await client.findOperation(teamId,target));return;}
  if (action === "hosted-resolve-experiment" || action === "hosted-prepare-experiment") {
    const { TrainingExperimentSetupRequestSchema } = await import("openpond-sdk/training");
    const input = TrainingExperimentSetupRequestSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("The inputs belong to another workspace.");
    const scope = { teamId, apiOrigin: new URL(baseUrl).origin };
    const projectId = await readHostedChatProject(scope);
    if (projectId && input.projectId && input.projectId !== projectId) throw new Error("The experiment input names a different Project from this chat.");
    const scoped = { ...input, projectId: input.projectId ?? projectId };
    const resolved = action === "hosted-resolve-experiment" ? await client.resolveExperiment(scoped) : await client.prepareExperiment(scoped);
    print(resolved);
    const modelProjectId = "preparation" in resolved ? resolved.preparation.plan.source.modelProject.id : resolved.configuration.id;
    if (projectId && !input.configuration) await attachHostedTrainingToChat({ ...scope, projectResource: { kind: "model", id: modelProjectId } });
    if (!projectId && action === "hosted-prepare-experiment") await attachModel(modelProjectId);
    return;
  }
  if(action==="hosted-review-placement") {const input=TrainingPreparationRequestSchema.parse(await readInput());if(input.teamId!==teamId)throw new Error("The inputs belong to another workspace.");print(await client.reviewPlacement(input,{deadlineAt:optionString(options,"deadlineAt")??undefined}));return;}
  if (action === "hosted-queue") {
    if (!parseBooleanOption(options.yes)) throw new Error("Queueing authorized training requires --yes.");
    const { TrainingOperationRequestSchema } = await import("openpond-sdk/training");
    const input = TrainingOperationRequestSchema.parse(await readInput());
    if (input.request.teamId !== teamId) throw new Error("The inputs belong to another workspace.");
    const operation = await client.queueRun(input);
    print(operation);
    await attachOperation(operation.id);
    if (operation.jobId) await attach(operation.jobId);
    return;
  }
  if(action==="hosted-stop-operation") {if(!target)throw new Error("Provide an operation ID.");const operation=await client.getOperation(teamId,target);print(await client.stopOperation(target,{teamId,expectedRevision:operation.revision}));return;}
  if(action==="hosted-review-operation") {if(!target)throw new Error("Provide an operation ID.");print(await client.reviewOperationPlacement(teamId,target));return;}
  if(action==="hosted-approve-operation-review") {if(!target||!parseBooleanOption(options.yes))throw new Error("Provide the reviewed control JSON and --yes.");const {TrainingOperationControlSchema,TrainingPlacementReviewSchema}=await import("openpond-sdk/training");const input=TrainingOperationControlSchema.extend({id:TrainingPreparationRequestSchema.shape.operationId,placementReview:TrainingPlacementReviewSchema}).strict().parse(await readInput());if(input.teamId!==teamId)throw new Error("The review belongs to another workspace.");const {id,...control}=input;print(await client.approveOperationReview(id,control));return;}
  if (action === "hosted-preparations") {
    const cursor = optionString(options, "cursor"), projectId = optionString(options, "projectId");
    const limit = parseIntegerOption(options.limit, "--limit");
    print(await client.listPreparations(teamId, {
      ...(cursor ? { afterId: cursor } : {}), ...(projectId ? { projectId } : {}),
      ...(limit === undefined ? {} : { limit }),
    })); return;
  }
  if (action === "hosted-preparation") {
    if (!target) throw new Error("hosted-preparation requires a preparation ID.");
    print(await client.getPreparation(teamId, target)); return;
  }
  if (action === "hosted-cancel-preparation") {
    const receipt = await readPreparationInput();
    print(await client.cancelPreparation(receipt.plan.id, {
      teamId, planHash: receipt.plan.contentHash, expectedRevision: receipt.revision,
    })); return;
  }
  if (action === "hosted-save-experiment-learning") {
    const { TrainingExperimentLearningRequestSchema } = await import("openpond-sdk/training");
    const input = TrainingExperimentLearningRequestSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("Experiment learning input belongs to a different workspace.");
    print(await client.saveExperimentLearning(input)); return;
  }
  if (action === "hosted-jobs") {
    print(await client.listJobs({
      limit: parseIntegerOption(options.limit, "--limit") ?? 100,
      ...(optionString(options, "cursor") ? { cursor: optionString(options, "cursor")! } : {}),
    })); return;
  }
  if (action === "hosted-prepare") {
    const input = TrainingPreparationRequestSchema.parse(await readInput());
    if (input.teamId !== teamId) throw new Error("Preparation input belongs to a different workspace.");
    print(await client.prepareRun(input)); return;
  }
  if (action === "hosted-import-sft-qualification") {
    const { TrainingSftQualificationPreparationImportSchema } = await import("openpond-sdk/training");
    const input = TrainingSftQualificationPreparationImportSchema.parse(await readInput());
    if (input.request.teamId !== teamId) throw new Error("Qualification preparation belongs to a different workspace.");
    print(await client.importSftQualificationPreparation(input)); return;
  }
  if (action === "hosted-start") {
    const receipt = await readPreparationInput();
    if (!parseBooleanOption(options.yes)) throw new Error("Starting paid hosted training requires --yes.");
    const estimateReviewFile = optionString(options, "estimateReviewFile");
    let estimateReview: TrainingEstimateReview | undefined;
    if (estimateReviewFile) {
      const bytes = await readFile(estimateReviewFile);
      if (bytes.byteLength > 64 * 1024 * 1024) throw new Error("Training estimate review input exceeds 64 MiB.");
      const raw: unknown = JSON.parse(bytes.toString("utf8"));
      const { TrainingEstimateSchema, TrainingEstimateReviewSchema } = await import("openpond-sdk/training");
      const review = TrainingEstimateReviewSchema.safeParse(raw);
      if (review.success) estimateReview = review.data;
      else {
        const estimate = TrainingEstimateSchema.parse(raw);
        if (estimate.teamId !== teamId || estimate.source.kind !== "preparation" ||
            estimate.source.id !== receipt.plan.id || estimate.source.contentHash !== receipt.plan.contentHash ||
            estimate.source.revision !== receipt.revision)
          throw new Error("Training estimate belongs to a different workspace or prepared plan.");
        estimateReview = estimate.review;
      }
    }
    const submitted = await client.startPreparation(receipt.plan.id, {
      teamId,
      planHash: receipt.plan.contentHash,
      expectedRevision: receipt.revision,
      ...(estimateReview ? { estimateReview } : {}),
      ...(receipt.plan.usageQuote ? { usageQuoteHash: receipt.plan.usageQuote.contentHash } : {}),
    });
    print(submitted);
    if (submitted.jobId) await attach(submitted.jobId);
    return;
  }
  if (action === "hosted-stage") {
    print(await client.stageArtifact(await readInput() as TrainingInputArtifactUpload)); return;
  }
  if (action === "hosted-submit" || action === "hosted-qualify") {
    const input = await parseAndVerifyTrainingJobSubmission(await readInput());
    if (action === "hosted-qualify" && (input.job.kind !== "policy_optimize" || input.job.executionMode !== "qualification")) {
      throw new Error("hosted-qualify requires an immutable policy_optimize submission with executionMode=qualification.");
    }
    if (!parseBooleanOption(options.yes)) throw new Error("Submitting paid hosted training requires --yes.");
    if (input.gpuSelection?.gpuCount === 2 || input.job.kind === "policy_optimize" && input.job.executionMode === "qualification") {
      const capabilities = await client.capabilities();
      if (input.gpuSelection?.gpuCount === 2 && !capabilities.policyDataParallel) {
        throw new Error("This hosted runtime has no qualified two-GPU policy-training image.");
      }
      if (input.job.kind === "policy_optimize" && input.job.executionMode === "qualification" && !capabilities.executionModes?.includes("qualification")) {
        throw new Error("This hosted runtime does not advertise original-learner qualification support.");
      }
    }
    const job = await client.createJob(input);
    if (job.teamId !== teamId || job.submissionHash !== input.contentHash || job.kind !== input.job.kind ||
      input.job.kind === "policy_optimize" && job.executionMode !== input.job.executionMode) {
      throw new Error(`Hosted submission response identity or execution mode mismatch; inspect hosted-status ${job.id} before attempting another submission.`);
    }
    await printAttached(job,job.id); return;
  }
  if (!target) throw new Error(`${action} requires a hosted job ID.`);
  if (action === "hosted-status") { print(await client.getJob(target)); return; }
  if (action === "hosted-save-model") {
    const { TrainingResultSaveCommandSchema } = await import("openpond-sdk/training");
    const command = TrainingResultSaveCommandSchema.parse(await readInput());
    if (command.request.teamId !== teamId) throw new Error("Save this result in its original workspace.");
    await printAttached(await client.saveResultModel(command.jobId, command.request), command.jobId); return;
  }
  if (action === "hosted-saved-model") { print(await client.savedModel(target, { teamId })); return; }
  if (action === "hosted-model-serving") {
    const input = await readInput();
    print(await client.modelServing(input.modelProjectId, { teamId, versionHash: input.versionHash })); return;
  }
  if (action === "hosted-control-model-serving" || action === "hosted-serve-workspace") {
    const { TrainingModelServingControlCommandSchema } = await import("openpond-sdk/training");
    const command = TrainingModelServingControlCommandSchema.parse(await readInput());
    if (command.request.teamId !== teamId) throw new Error("Control serving in its original workspace.");
    if (action === "hosted-serve-workspace" && command.request.action !== "activate") throw new Error("Workspace serving requires a reviewed activation.");
    if (command.request.action === "activate" && !parseBooleanOption(options.yes)) throw new Error("Activating billed serving capacity requires --yes.");
    print(await client.controlModelServing(command.modelProjectId, command.request,
      action === "hosted-serve-workspace" ? { audience: "workspace" } : undefined)); return;
  }
  if (action === "hosted-result") { print(await client.result(target, { teamId })); return; }
  if (action === "hosted-report") {
    const before = await client.getJob(target);
    const [events, outputs] = await Promise.all([client.events(target), client.outputs(target)]);
    const job = await client.getJob(target);
    if (job.id !== target || job.teamId !== teamId || before.id !== target || before.teamId !== teamId) {
      throw new Error("Hosted report status identity mismatch.");
    }
    const recoverySourceJob = job.recovery ? await client.getJob(job.recovery.sourceJobId) : undefined;
    const servingEvidence = job.rolloutProgress.groupsTarget === 0
      ? (await import("./training-hosted-serving-report")).parseHostedServingReportEvidence(await readNativeInspection(target), job)
      : undefined;
    const { buildHostedTrainingReport } = await import("./training-hosted-report");
    print(buildHostedTrainingReport({
      job, events, outputs, recoverySourceJob, servingEvidence, versionBeforeRead: before.version, generatedAt: new Date().toISOString(),
    }));
    return;
  }
  if (action === "hosted-evaluation-tasks") {
    const evaluationId = optionString(options, "evaluationId");
    if (!evaluationId) throw new Error("hosted-evaluation-tasks requires --evaluation-id from hosted-artifacts.");
    const outputs = await client.outputs(target);
    const evaluation = outputs.outputs.find(output => output.kind === "evaluation" && output.id === evaluationId);
    if (!evaluation) throw new Error("Evaluation does not belong to this job's retained outputs.");
    print(await client.evaluationTasks(target, { id: evaluation.id, contentHash: evaluation.contentHash }, {
      cursor: optionString(options, "cursor") || undefined,
      limit: parseIntegerOption(options.limit, "--limit"),
    }));
    return;
  }
  if (action === "hosted-trajectory") {
    const trajectoryId = optionString(options, "trajectoryId");
    if (!trajectoryId) throw new Error("hosted-trajectory requires --trajectory-id <receipt-id> from hosted-inspect.");
    const response = await request(new URL(`/v1/managed-rl/jobs/${encodeURIComponent(target)}/trajectories/${encodeURIComponent(trajectoryId)}`, baseUrl), { headers });
    if (!response.ok) throw new Error(`Hosted trajectory read failed (${response.status}).`);
    print(await response.json()); return;
  }
  if (action === "hosted-feedback") {
    const { readHostedGraderFeedback } = await import("./training-hosted-feedback");
    print(await readHostedGraderFeedback({
      jobId: target, baseUrl, headers, request,
      trajectoryId: optionString(options, "trajectoryId") || undefined,
      evaluationId: optionString(options, "evaluationId") || undefined,
      taskId: optionString(options, "taskId") || undefined,
    }));
    return;
  }
  if (action === "hosted-inspect") {
    print(await readNativeInspection(target)); return;
  }
  if (action === "hosted-recover") {
    if (!parseBooleanOption(options.yes)) throw new Error("hosted-recover requires --yes for its explicit funded execution request.");
    const { jobId, ...recovery } = await readInput();
    if (typeof jobId !== "string" || !jobId) throw new Error("hosted-recover requires jobId in its input JSON.");
    const recovered = await client.recoverCheckpoint(jobId, recovery);
    await printAttached(recovered, recovered.id); return;
  }
  if (action === "hosted-cancel") {
    await printAttached(await cancelHostedTrainingJob(client, target, teamId),target); return;
  }
  if (action === "hosted-stop-after-group") {
    if (!parseBooleanOption(options.yes)) throw new Error("hosted-stop-after-group requires --yes to shorten the admitted training schedule.");
    await printAttached(await stopHostedTrainingJobAfterGroup(client, target, teamId),target); return;
  }
  if (action === "hosted-artifacts") { print(await client.outputs(target)); return; }
  if (action === "hosted-logs") { print(await client.logs(target)); return; }
  if (action === "hosted-events") { print(await client.events(target)); return; }
  if (action === "hosted-watch" && watchOptions) {
    await watchHostedTrainingJob({ client, jobId: target, teamId, options: watchOptions, print, requestBound, readNativeInspection });
    return;
  }
  throw new Error(`Unknown hosted training command: ${action}`);
}
