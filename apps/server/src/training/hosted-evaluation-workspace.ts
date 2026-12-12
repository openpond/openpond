import { createTrainingClient, OpenPondTrainingApiError, TrainingExecutionListQuerySchema, TrainingOperationListQuerySchema, TrainingOperationStatusSchema } from "openpond-sdk/training";
import { readHostedWeightSpace } from "./hosted-weight-space-read.js";
import { DesktopCorrectionsRequestSchema, DesktopCorrectionsStateSchema } from "@openpond/contracts";
import {EvaluationOperationRecoveryPageSchema,RecoverableEvaluationActionSchema} from "@openpond/contracts";
import { createModelProjectsClient } from "openpond-sdk/model-projects";
import { OpenPondToolLearningClient } from "openpond-sdk/tool-learning";
import {validateReviewedEvaluationIntent,validateReviewedEvaluationCommand} from "./reviewed-evaluation-operation.js";
import {OpenPondProfileEvaluationDiscoveryClient} from "openpond-sdk/experiments";
import { connectedWorkspaceOperations, connectedWorkspaceRequest } from "./connected-workspace.js";
import { ConnectedEvidenceClient } from "openpond-sdk/connected-evidence";
import { readHostedEvaluationModels } from "./hosted-evaluation-models.js";
import { contentHash } from "@openpond/harness";
import type { SqliteStore } from "../store/store.js";
import { experimentFeedbackSummary,createFeedbackSummaryReader } from "../evaluations/experiment-feedback-summary.js";
import { projectHostedCaseUsage } from "./hosted-case-usage.js";
import { OpenPondModelTasksetRunsClient } from "openpond-sdk/model-taskset-runs";
import { attachHostedDatasetGrader } from "./hosted-grader-attachment.js";
import { hostedDatasetAuthoring } from "./hosted-dataset-authoring.js";
import { OpenPondExperimentInspectionClient } from "openpond-sdk/experiments";
import { OpenPondGraderInspectionClient, GraderCatalogQuerySchema, GraderUsageQuerySchema } from "openpond-sdk/learning";
import { OpenPondModelStarterAttemptsClient, ModelStarterAttemptChoicesQuerySchema } from "openpond-sdk/model-starter-attempts";
import { OpenPondLearningClient, LearningReadRequestSchema, LearningCommandRequestSchema } from "openpond-sdk/learning";
import { z } from "zod";
import { OpenPondExperimentError, OpenPondExperimentsClient, ExperimentListQuerySchema, RunExperimentSchema, PrepareHarnessExperimentSchema, ExperimentScoringRequestSchema } from "openpond-sdk/experiments";
import { OpenPondTrainingProjectClient } from "openpond-sdk/training-projects";
import { OpenPondDatasetPopulationClient, DatasetPopulationQuerySchema, OpenPondDatasetWorkspaceClient, DatasetWorkspaceListQuerySchema, DatasetWorkspaceWriteSchema, DatasetWorkspacePublishSchema } from "openpond-sdk/dataset-workspaces";
import { OpenPondDatasetMarketplaceClient, CatalogBrowse, CatalogCategoriesQuerySchema, AdoptCatalogDataset, PublishCatalogDataset, CatalogVisibilityChange } from "openpond-sdk/dataset-marketplace";
import { OpenPondTasksetCatalogClient } from "openpond-sdk/taskset-catalog";
import { OpenPondTasksetPackageClient, inspectDatasetTrainingReviewPackage } from "openpond-sdk/taskset-packages";
import { catalogReadFetch, DesktopCatalogAccessError, DesktopCatalogReadError, type DesktopCatalogCache } from "./desktop-catalog-cache.js";
import { evaluationCatalogInvalidation, readDesktopEvaluationCatalog } from "./desktop-evaluation-catalog.js";
import { readProjectTrainingRequestIds } from "./project-training-requests.js";

const Id = z.string().trim().min(1).max(240);
const Envelope = z.object({ teamId: Id, projectId: Id.nullable().default(null), operation: z.enum([
  ...connectedWorkspaceOperations, "workspaceIdentity", "connectedSummary", "recordedExecution", "toolConnections", "datasets", "datasetReviewSource", "desktopCorrections",
  "prepareOperation", "acknowledgeOperation", "retainOperation", "pendingOperations", "trainingRequests", "stopTrainingRequest", "feedbackSummary", "harnessSources", "profileEvaluationDiscovery", "diagnostics",
  "modelNativeRuns", "datasetExperiments", "experiments", "trainingExecutions", "projects", "marketplaceCategories", "marketplaceVisibility", "marketplacePublish", "marketplaceChangeVisibility", "marketplaceBrowse", "marketplaceDetail", "marketplacePreview", "marketplaceAdopt", "marketplaceRetained", "marketplaceChecks", "resolveDataset", "datasetPopulation", "catalogDatasets", "catalogDataset", "attachDatasetGrader", "createDraft", "saveDraft", "saveDraftFile", "draftFiles", "draftFile", "publishDraft", "uploadFolder", "caseUsage", "case", "graderModels", "graderCatalog", "graderVersions", "graderUsage", "modelChoices", "learningRelay", "inventory", "dataset", "datasetVersions", "datasetVersion", "beginDatasetVersion", "saveDataset", "validateDataset", "publishDataset", "run", "prepareHarness", "experiment", "duplicate", "result", "cancel", "score", "passes", "pass", "passResult", "cancelPass", "compare",
]), value: z.unknown().optional(), catalog: z.enum(["snapshot", "fresh", "latest"]).optional() }).strict();
const Identity = z.object({ id: Id }).passthrough();
type Access = { apiBaseUrl: string; token: string; teamId: string; actorId?: string };

/** The Desktop process owns credentials; the hosted service owns all dispatch,
 * accounting, immutable evidence and authorization. A transport retry carries
 * its original operation ID and never becomes another execution locally. */
export function createHostedEvaluationWorkspace(input: { store:Pick<SqliteStore,"prepareEvaluationOperation"|"acknowledgeEvaluationOperation"|"retainEvaluationOperation"|"pendingEvaluationOperations"|"readPendingEvaluationOperation"|"readChatTrainingCardMetadata">;
  resolveAccess: () => Promise<Access>;resolveActorId?:()=>Promise<string>; fetch?: typeof fetch; catalogCache?: DesktopCatalogCache }) {
  const readFeedback=createFeedbackSummaryReader();
  const readCatalogFetch = catalogReadFetch(input.fetch);
  return { async request(value: unknown, signal?: AbortSignal) {
    const request = Envelope.parse(value);
    if (request.catalog && request.operation === "stopTrainingRequest") throw new DesktopCatalogAccessError();
    const affected = !request.catalog && evaluationCatalogInvalidation(request.operation, request.value);
    const invalidate = affected ? input.catalogCache?.captureInvalidation(affected) : undefined;
    const scopedRead = request.catalog || request.operation === "diagnostics";
    const access = await (scopedRead && input.catalogCache ? input.catalogCache.resolveAccess() : input.resolveAccess());
    if (request.teamId !== access.teamId) {
      if (scopedRead) throw new DesktopCatalogAccessError();
      throw new Error("The active workspace changed. Refresh before continuing.");
    }
    if (request.catalog) {
      const projects = new OpenPondTrainingProjectClient({ baseUrl: access.apiBaseUrl, apiKey: access.token, teamId: access.teamId, fetch: readCatalogFetch });
      return readDesktopEvaluationCatalog({ access, request, projects, cache: input.catalogCache,
        load: (project, catalogSignal) => dispatch(request, access, project, catalogSignal) });
    }
    const result = await dispatch(request, access, undefined, signal);
    await invalidate?.().catch(() => undefined);
    return result;
  } };

  async function dispatch(request: z.infer<typeof Envelope>, access: Access, knownProject?: Awaited<ReturnType<OpenPondTrainingProjectClient["get"]>> | null, signal?: AbortSignal) {
    if (request.operation === "workspaceIdentity")
      return { teamId: access.teamId, apiOrigin: new URL(access.apiBaseUrl).origin };
    if (request.operation === "desktopCorrections") {
      const query = DesktopCorrectionsRequestSchema.parse(request.value);
      if (!input.resolveActorId || await input.resolveActorId() !== query.actorId)
        throw new Error("The signed-in account changed. Refresh before continuing.");
      const client = new OpenPondDatasetWorkspaceClient({ baseUrl: access.apiBaseUrl, apiKey: access.token,
        teamId: access.teamId, fetch: input.fetch });
      let result: unknown;
      if (query.action === "choices") {
        const datasets = [];
        let cursor: string | undefined;
        do {
          const page = await client.list({ cursor });
          datasets.push(...page.datasets.filter(item => item.ownerScope === "personal" && item.status === "draft")
            .map(({ id, name, revision }) => ({ id, name, revision })));
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        result = { datasets };
      } else {
        if (query.action === "select" && (!query.datasetId || query.expectedSelectionRevision === undefined))
          throw new Error("Choose a Dataset and its current setting revision.");
        const { modelId, ...state } = query.action === "select"
          ? await client.selectCorrectionsDataset(query.datasetId!, query.expectedSelectionRevision!) : await client.defaultCorrections();
        void modelId;
        if (state.actorId !== query.actorId) throw new Error("The signed-in account changed. Refresh before continuing.");
        result = DesktopCorrectionsStateSchema.parse(state);
      }
      if (contentHash(await input.resolveAccess()) !== contentHash(access) || await input.resolveActorId() !== query.actorId)
        throw new Error("The signed-in account or workspace changed. Refresh before continuing.");
      return result;
    }
    // A shared project or page read has a server-owned timeout. One tab
    // closing must not cancel a second tab's request.
    const sharedOperations = request.operation === "trainingRequests" ? input.catalogCache : undefined;
    const catalogFetch = request.catalog && signal ? catalogReadFetch(input.fetch, signal) : readCatalogFetch;
    const options = { baseUrl: access.apiBaseUrl, apiKey: access.token, teamId: access.teamId,
      fetch: sharedOperations || request.catalog ? catalogFetch : input.fetch };
    if (request.operation === "modelNativeRuns") {
      const query = z.object({ modelProjectId: z.string().trim().min(1).max(500), limit: z.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(2048).optional() }).strict().parse(request.value);
      const { modelProjectId, ...pagination } = query;
      const actorId = await input.resolveActorId?.();
      const page = await createModelProjectsClient({ baseUrl: access.apiBaseUrl, headers: { Authorization: `Bearer ${access.token}`, "x-openpond-team-id": access.teamId }, fetch: input.fetch }).nativeRuns(modelProjectId, { ...pagination, teamId: access.teamId });
      if (contentHash(await input.resolveAccess()) !== contentHash(access) || await input.resolveActorId?.() !== actorId)
        throw new Error("The signed-in account or workspace changed. Refresh before continuing.");
      return page;
    }
    const experiments = new OpenPondExperimentsClient(options);
    const connected = new ConnectedEvidenceClient(options);
    const projects = new OpenPondTrainingProjectClient(options);
    const datasets = new OpenPondDatasetWorkspaceClient(options);
    const catalog = new OpenPondTasksetCatalogClient(options);
    if (request.operation === "datasets") return datasets.list({ ...DatasetWorkspaceListQuerySchema.parse(request.value ?? {}), projectId: request.projectId ?? undefined });
    if (request.operation === "toolConnections") {
      const models = await createModelProjectsClient({ baseUrl: access.apiBaseUrl, headers: {
        Authorization: `Bearer ${access.token}`, "X-OpenPond-Team-Id": access.teamId,
      }, fetch: input.fetch }).list();
      const pages = await Promise.all(models.map(async model => {
        const client = new OpenPondToolLearningClient({ ...options, projectId: model.id });
        const items = []; let after: string | undefined;
        do { const page = await client.installations(after); items.push(...page.items); after = page.nextCursor ?? undefined; } while (after);
        return items;
      }));
      return { installations: pages.flat() };
    }
    if(["prepareOperation","acknowledgeOperation","retainOperation","pendingOperations"].includes(request.operation)) {
      const actorId=await input.resolveActorId?.();
      if(!actorId?.trim())throw new Error("An authenticated account identity is required to retain operation recovery.");
      const scopeHash=contentHash({actorId,apiOrigin:new URL(access.apiBaseUrl).origin,teamId:access.teamId,projectId:request.projectId});
      const fence=async()=> {if(await input.resolveActorId?.()!==actorId||contentHash(await input.resolveAccess())!==contentHash(access))throw new Error("Reviewed operation authority changed.");};
      const Action=RecoverableEvaluationActionSchema;
      if(request.operation==="pendingOperations") {
        const data=z.object({action:Action,cursor:z.string().optional(),limit:z.number().int().min(1).max(100).default(100)}).strict().parse(request.value);
        const result=EvaluationOperationRecoveryPageSchema.parse(await input.store.pendingEvaluationOperations({...data,scopeHash}));await fence();return result;
      }
      const data=z.object({action:z.string().trim().min(1).max(100),intentHash:z.string().regex(/^[a-f0-9]{64}$/),
        ...(request.operation!=="prepareOperation"?{id:z.uuid()}:{}),
        ...(request.operation==="acknowledgeOperation"?{expectedPhase:z.literal("reviewed").optional()}:{}),
        ...(request.operation==="prepareOperation"?{reviewedIntent:z.unknown().optional()}:{}),
        ...(request.operation==="retainOperation"?{command:z.unknown(),phase:z.enum(["reviewed","dispatching"]).default("reviewed")}:{}),}).strict().parse(request.value);
      const scope={scopeHash,action:data.action,intentHash:data.intentHash};
      await fence();
      if(request.operation==="retainOperation") {
        Action.parse(data.action);const id=z.uuid().parse("id" in data?data.id:undefined),command="command" in data?data.command:undefined;
        const original=await input.store.readPendingEvaluationOperation({...scope,id});await fence();
        const validated=validateReviewedEvaluationCommand({...scope,id,actorId,teamId:access.teamId,projectId:request.projectId,intent:original.reviewedIntent,command});
        const result=await input.store.retainEvaluationOperation({...scope,id,command:validated,phase:z.enum(["reviewed","dispatching"]).parse("phase" in data?data.phase:"reviewed")});await fence();return result;
      }
      const result=request.operation==="prepareOperation"?await input.store.prepareEvaluationOperation({...scope,...("reviewedIntent" in data&&data.reviewedIntent!==undefined?{reviewedIntent:validateReviewedEvaluationIntent(data.action,data.reviewedIntent,{actorId,teamId:access.teamId,projectId:request.projectId})}:{})})
        :await input.store.acknowledgeEvaluationOperation({...scope,id:z.uuid().parse("id" in data?data.id:undefined),...("expectedPhase" in data&&data.expectedPhase!==undefined?{expectedPhase:z.literal("reviewed").parse(data.expectedPhase)}:{})});
      await fence();return result;
    }
    const selectedProjectId = request.projectId;
    const selectedProject = knownProject !== undefined ? knownProject : !selectedProjectId ? null
      : sharedOperations
        ? await sharedOperations.readProject(access, selectedProjectId, () => projects.get(selectedProjectId))
        : await projects.get(selectedProjectId);
    if (selectedProject) {
      const project = selectedProject;
      if (project.archived) throw new Error("This Project is archived. Select an available Project or All projects.");
    }
    const outsideSelectedProject = (project: { id: string } | undefined) =>
      request.projectId !== null && project?.id !== request.projectId;
    const assertProject = (project: { id: string } | undefined) => {
      if (outsideSelectedProject(project)) throw new Error("This resource belongs to another Project.");
    };
    const requireDataset = async (id: string) => {
      const result = await datasets.get(id);
      if (request.projectId && result.originProjectId !== request.projectId && !selectedProject?.content.resources.some(resource => resource.kind === "dataset" && (resource.resourceId === result.datasetId || resource.resourceId === result.publication?.tasksetId || resource.release && result.publication && resource.release.id === result.publication.release.id && resource.release.contentHash === result.publication.release.contentHash))) throw new Error("This Dataset is not associated with the selected Project.");
      return result;
    };
    const ownedExecution = async (id: string) => {
      const result = await experiments.get(id, { signal });
      if (outsideSelectedProject(result.request.project))
        throw new OpenPondExperimentError(404, "experiment_not_found", "This Benchmark is unavailable in the selected Project.");
      return result;
    };
    const ownedRecorded = async (id: string) => { const result = await connected.recordedExecution(id); assertProject({id:result.request.projectId}); return result; };
    const ownedWeightSpace=async(id:string)=>{
      const actorId=await input.resolveActorId?.();if(!actorId)throw new Error("Authenticate before reading weight-space grading.");
      return readHostedWeightSpace({teamId:access.teamId,actorId,apiOrigin:new URL(access.apiBaseUrl).origin,
        projectId:request.projectId,action:"get",id},async()=>{
          const current=await input.resolveAccess(),currentActor=await input.resolveActorId?.();
          if(!currentActor)throw new Error("The editing account changed.");return {...current,actorId:currentActor};
        },input.fetch);
    };
    const ownedPass = async (id: string) => { const result = await experiments.scoringPass(id);
      if(result.request.executionKind === "recorded_evidence") await ownedRecorded(result.request.execution.id);
      else if(result.request.executionKind==="weight_space")await ownedWeightSpace(result.request.execution.id);
      else await ownedExecution(result.request.execution.id); return result; };
    const connectedResult = await connectedWorkspaceRequest(connected,request.operation,request.value,request.projectId,requireDataset);
    if (connectedResult) return connectedResult.value;
    if (request.operation === "connectedSummary") {
      const value = z.object({from:z.iso.datetime(),to:z.iso.datetime(),projectId:Id.optional()}).strict().parse(request.value);
      if (request.projectId && value.projectId !== request.projectId) throw new Error("This summary belongs to another Project.");
      return connected.homeSummary(value);
    }
    if(request.operation === "recordedExecution") return ownedRecorded(Identity.parse(request.value).id);
    if (request.operation === "profileEvaluationDiscovery") {
      const data=z.object({profileRepositoryId:Id}).strict().parse(request.value);
      if(selectedProject&&!selectedProject.content.targets.some(item =>
        (item.target.kind==="harness"||item.target.kind==="suite")&&item.target.profileRepositoryId===data.profileRepositoryId))
        throw new Error("This Profile evaluation source is not selected in the current Project.");
      return new OpenPondProfileEvaluationDiscoveryClient(options).read({...data,...(request.projectId?{trainingProjectId:request.projectId}:{})});
    }
    if (request.operation === "harnessSources") return experiments.harnessSources(
      z.object({cursor:z.string().min(1).max(8192).optional()}).strict().parse(request.value??{}),
    );
    if (["createDraft", "saveDraft", "saveDraftFile", "draftFiles", "draftFile", "publishDraft", "uploadFolder"].includes(request.operation)) return hostedDatasetAuthoring({ client: datasets, teamId: access.teamId, projectId: request.projectId, ownerScope: selectedProject?.ownerScope, operation: request.operation, value: request.value, requireDataset });
    if (request.operation === "attachDatasetGrader") return attachHostedDatasetGrader({ value: request.value, learning: new OpenPondLearningClient({ ...options, scope: access.teamId }), datasets, requireDataset });
    const inspection = new OpenPondGraderInspectionClient(options);
    if (request.operation === "datasetExperiments") {
      const query = ExperimentListQuerySchema.pick({ datasetHash: true, afterId: true, search: true, limit: true }).extend({ datasetHash: ExperimentListQuerySchema.shape.datasetHash.unwrap() }).strict().parse(request.value);
      return experiments.list({ ...query, ...(request.projectId ? { projectId: request.projectId } : {}) });
    }
    if (request.operation === "trainingRequests") {
      const query = TrainingOperationListQuerySchema.omit({ projectId: true }).strict().parse(request.value ?? {});
      const actorId = access.actorId ?? await input.resolveActorId?.();
      if (!actorId) throw new DesktopCatalogAccessError();
      const client = createTrainingClient({
        baseUrl: access.apiBaseUrl, headers: { Authorization: `Bearer ${access.token}`, "X-OpenPond-Team-Id": access.teamId },
        fetch: sharedOperations || !signal ? options.fetch : catalogReadFetch(input.fetch, signal),
      });
      const projectId = request.projectId;
      const load = () => client.listOperations(access.teamId, { ...query, ...(projectId ? { projectId } : {}) });
      const scope = { kind: "trainingRequests", projectId, revision: selectedProject && contentHash(selectedProject), query };
      const [page, linkedIds] = await Promise.all([
        sharedOperations ? sharedOperations.sharePage(access, scope, load) : load(),
        projectId && !query.afterId ? readProjectTrainingRequestIds(input.store, { ...access, actorId, projectId }) : undefined,
      ]);
      const items = page.items.filter(item => !projectId || item.request.projectId === projectId);
      const listed = new Set(items.map(item => item.id));
      const linked = await Promise.all((linkedIds ?? []).filter(id => !listed.has(id)).slice(0, 100 - items.length).map(async id => {
        try { return await client.getOperation(access.teamId, id); }
        catch (error) {
          if ((error instanceof OpenPondTrainingApiError || error instanceof DesktopCatalogReadError) &&
              [403, 404].includes(error.status)) return null;
          throw error;
        }
      }));
      const current = await input.resolveAccess();
      if (contentHash(current) !== contentHash(access) || (current.actorId ?? await input.resolveActorId?.()) !== actorId)
        throw new DesktopCatalogAccessError();
      return { ...page, items: [...items, ...linked.filter(operation => operation && (!operation.request.projectId || operation.request.projectId === projectId))] };
    }
    if (request.operation === "stopTrainingRequest") {
      const { id, requestHash, actorId } = TrainingOperationStatusSchema.pick({ id: true, requestHash: true })
        .extend({ actorId: Id }).strict().parse(request.value);
      const fence = async () => {
        signal?.throwIfAborted();
        if (await input.resolveActorId?.() !== actorId || contentHash(await input.resolveAccess()) !== contentHash(access))
          throw new DesktopCatalogAccessError();
      };
      const client = createTrainingClient({
        baseUrl: access.apiBaseUrl, headers: { Authorization: `Bearer ${access.token}`, "X-OpenPond-Team-Id": access.teamId },
        fetch: async (url, init) => {
          await fence();
          const timeout = AbortSignal.timeout(20_000);
          return (input.fetch ?? fetch)(url, { ...init, redirect: "error",
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        },
      });
      const current = await client.getOperation(access.teamId, id);
      const projectId = request.projectId;
      const belongs = !projectId || current.request.projectId === projectId ||
        (!current.request.projectId && (await readProjectTrainingRequestIds(input.store, { ...access, actorId, projectId })).includes(id));
      if (!belongs || current.requestHash !== requestHash) throw new DesktopCatalogAccessError();
      const result = current.canStop ? await client.stopOperation(id, { teamId: access.teamId, expectedRevision: current.revision }) : current;
      await fence();
      if (result.requestHash !== requestHash) throw new DesktopCatalogAccessError();
      return result;
    }
    if (request.operation === "trainingExecutions") return createTrainingClient({
      baseUrl: access.apiBaseUrl, headers: { Authorization: `Bearer ${access.token}`, "X-OpenPond-Team-Id": access.teamId }, fetch: options.fetch,
    }).listExecutions(access.teamId, { ...TrainingExecutionListQuerySchema.parse(request.value ?? {}), ...(request.projectId ? { projectId: request.projectId } : {}) });
    if (request.operation === "experiments") return experiments.list({ ...ExperimentListQuerySchema.parse(request.value ?? {}), ...(request.projectId ? { projectId: request.projectId } : {}) });
    if (request.operation === "projects") {
      const page = await projects.list(z.object({ cursor: Id.optional() }).strict().parse(request.value ?? {}));
      return selectedProject && !page.projects.some(project => project.id === selectedProject.id)
        ? { ...page, projects: [...page.projects, selectedProject] } : page;
    }
    if (request.operation === "graderModels") return readHostedEvaluationModels(access);
    if (request.operation === "graderCatalog") { const { allProjects, ...query } = z.object({ allProjects: z.boolean().optional() }).passthrough().parse(request.value ?? {}); return inspection.catalog(GraderCatalogQuerySchema.parse({ ...query, ...(request.projectId && !allProjects ? { projectId: request.projectId } : {}) })); }
    if (request.operation === "graderVersions") { const data = z.object({ id: Id, beforeRevision: z.number().int().positive().optional() }).parse(request.value); return inspection.versions(data.id, { beforeRevision: data.beforeRevision }); }
    if (request.operation === "graderUsage") { const data = Identity.parse(request.value); return inspection.usage(data.id, GraderUsageQuerySchema.parse(data.query)); }
    if (request.operation === "feedbackSummary") {
      const data=z.object({id:Id}).strict().parse(request.value),run=await ownedExecution(data.id);
      if(!run.summary.resultAvailable)throw new Error("This Experiment has no retained result yet.");
      return readFeedback(contentHash({origin:access.apiBaseUrl,teamId:access.teamId,projectId:request.projectId,credentialHash:contentHash(access.token),id:data.id,manifestHash:run.summary.manifestHash}),async()=> {
        const evidence=await experiments.result(data.id);
        const execution = evidence.manifest.lineage?.execution;
        if (evidence.executionId !== data.id || evidence.manifest.teamId !== access.teamId ||
            execution?.id !== data.id || execution.contentHash !== run.summary.manifestHash)
          throw new Error("Result evidence belongs to another Experiment manifest.");
        return experimentFeedbackSummary({experimentId:data.id,executionManifestHash:run.summary.manifestHash,total:run.summary.totalCount,graders:run.configuration.graders,evidence});
      });
    }
    if (request.operation === "diagnostics") {
      const data = z.object({ id: Id, manifestHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        afterSequence: z.number().int().nonnegative().optional(), afterCallId: z.string().min(1).max(500).optional(),
      }).strict().parse(request.value);
      // The hosted diagnostics endpoint authorizes the run in the active team.
      // A selected Project still requires checking the run's Project binding.
      const execution = request.projectId || !data.manifestHash ? await ownedExecution(data.id) : null;
      const manifestHash = data.manifestHash ?? execution?.summary.manifestHash;
      if (execution && execution.summary.manifestHash !== manifestHash)
        throw new Error("Diagnostics differ from the selected execution.");
      const result = await experiments.diagnostics(data.id, { ...data, manifestHash, signal });
      await input.catalogCache?.assertAccess(access);
      return result;
    }
    if (request.operation === "caseUsage") { const data = z.object({ id: Id, receiptId: z.string().min(1).max(500) }).strict().parse(request.value); const run = await ownedExecution(data.id); const result = await new OpenPondModelTasksetRunsClient(options).result(data.id); return projectHostedCaseUsage(run, result, data.receiptId); }
    if (request.operation === "case") { const data = z.object({ id: Id, receiptId: z.string().min(1).max(500), afterId: z.string().max(500).optional() }).parse(request.value); const execution = await ownedExecution(data.id); return new OpenPondExperimentInspectionClient(options).case(data.id, data.receiptId, { afterId: data.afterId, manifestHash: execution.summary.manifestHash }); }
    if (request.operation === "modelChoices") return new OpenPondModelStarterAttemptsClient(options).choices(ModelStarterAttemptChoicesQuerySchema.parse({ modelProjectId: null, ...z.object({ taskset: z.unknown() }).parse(request.value) }));
    if (request.operation === "learningRelay") {
      const relay = z.object({ endpoint: z.enum(["read", "commands"]), request: z.unknown() }).strict().parse(request.value);
      const body = (relay.endpoint === "read" ? LearningReadRequestSchema : LearningCommandRequestSchema).parse(relay.request);
      if (body.scope !== access.teamId) throw new Error("Learning workspace differs from the active connection.");
      const response = await (input.fetch ?? fetch)(`${access.apiBaseUrl}/v1/learning/${relay.endpoint}`, {
        method: "POST", redirect: "error", headers: { Authorization: `Bearer ${access.token}`,
          "X-OpenPond-Team-Id": access.teamId, "Content-Type": "application/json",
          ...(request.projectId && relay.endpoint === "commands" ? { "X-OpenPond-Project-Id": request.projectId } : {}),
        }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(z.object({ message: z.string().optional() }).passthrough().parse(result).message ?? `Workspace learning request failed (${response.status}).`);
      return result;
    }
    const marketplace = new OpenPondDatasetMarketplaceClient(options);
    if (request.operation === "marketplaceCategories") return marketplace.categories(CatalogCategoriesQuerySchema.parse(request.value ?? {}));
    if (request.operation === "marketplaceVisibility") return marketplace.visibility(Identity.parse(request.value).id);
    if (request.operation === "marketplacePublish") return marketplace.publish(PublishCatalogDataset.parse(request.value));
    if (request.operation === "marketplaceChangeVisibility") return marketplace.changeVisibility(CatalogVisibilityChange.parse(request.value));
    if (request.operation === "marketplaceBrowse") return marketplace.browse(CatalogBrowse.parse(request.value ?? {}));
    if (request.operation === "marketplaceDetail") return marketplace.get(Identity.parse(request.value).id);
    if (request.operation === "marketplacePreview") return marketplace.preview(Identity.parse(request.value).id);
    if (request.operation === "marketplaceRetained") return marketplace.retained(Identity.parse(request.value).id);
    if (request.operation === "marketplaceChecks") { const data = z.object({ id: Id, operationId: Id }).strict().parse(request.value); return marketplace.checks(data.operationId, data.id); }
    if (request.operation === "marketplaceAdopt") {
      const data = AdoptCatalogDataset.parse(request.value);
      if ((data.projectId ?? null) !== request.projectId) throw new Error("Dataset import Project differs from the selected Project.");
      const { receipt, destinationProjectId } = await marketplace.adoptWithDestination(data, { signal });
      if (!destinationProjectId) throw new Error("The Dataset import returned a receipt. Project confirmation is pending.");
      const project = await projects.get(destinationProjectId, signal);
      if (project.archived || !project.content.resources.some(resource => resource.kind === "dataset" && resource.resourceId === receipt.tasksetId &&
        resource.release?.id === receipt.release.id && resource.release.contentHash === receipt.release.contentHash))
        throw new Error("The destination Project does not list the imported Dataset release.");
      return receipt;
    }
    if (request.operation === "catalogDatasets") return catalog.list({
      ...z.object({ afterId: z.string().trim().min(1).max(2_000).optional(), limit: z.number().int().min(1).max(100).optional(),
        search: z.string().trim().max(100).optional(), sort: z.enum(["id", "name", "updated"]).optional() }).strict().parse(request.value ?? {}),
      ...(request.projectId ? { projectId: request.projectId } : {}),
    });
    if (request.operation === "catalogDataset") return catalog.get(Identity.parse(request.value).id);
    if (request.operation === "resolveDataset") return catalog.resolve(z.object({ release: DatasetPopulationQuerySchema.shape.release }).strict().parse(request.value).release);
    if (request.operation === "datasetReviewSource") {
      const { release } = z.object({ release: DatasetPopulationQuerySchema.shape.release }).strict().parse(request.value);
      return inspectDatasetTrainingReviewPackage(await new OpenPondTasksetPackageClient(options).getByRelease(release));
    }
    if (request.operation === "datasetPopulation") return new OpenPondDatasetPopulationClient(options).read(DatasetPopulationQuerySchema.parse(request.value));
    if (request.operation === "inventory") {
      const query = z.object({ cursor: z.string().max(2_000).optional(), catalogCursor: z.string().max(2_000).optional(), afterId: Id.optional(), search: z.string().max(100).optional(), sort: z.enum(["id", "name", "updated"]).optional() }).parse(request.value ?? {});
      const [projectPage, datasetPage, experimentPage, releasedDatasets] = await Promise.all([projects.list(), datasets.list({ cursor: query.cursor, projectId: request.projectId ?? undefined, search: query.search, sort: query.sort }), experiments.list({ ...(request.projectId ? { projectId: request.projectId } : {}), ...(query.afterId ? { afterId: query.afterId } : {}), ...(query.search !== undefined ? { search: query.search } : {}) }), catalog.list({ limit: 100, afterId: query.catalogCursor, ...(request.projectId ? { projectId: request.projectId } : {}), search: query.search, sort: query.sort })]);
      return { teamId: access.teamId, apiOrigin: new URL(access.apiBaseUrl).origin, projects: { ...projectPage, projects: selectedProject && !projectPage.projects.some(project => project.id === selectedProject.id) ? [...projectPage.projects, selectedProject] : projectPage.projects }, releasedDatasets, datasets: datasetPage, experiments: experimentPage };
    }
    if (request.operation === "saveDataset") { const write = DatasetWorkspaceWriteSchema.parse(request.value); if (request.projectId !== (write.originProjectId ?? null)) throw new Error("Dataset origin differs from the selected Project."); return datasets.save(write); }
    if (["dataset", "datasetVersions", "datasetVersion", "beginDatasetVersion", "validateDataset", "publishDataset"].includes(request.operation)) {
      const data = Identity.parse(request.value); const result = await requireDataset(data.id);
      if (request.operation === "dataset") return result;
      if (request.operation === "datasetVersions") return datasets.versions(data.id, { beforeRevision: data.beforeRevision === undefined ? undefined : z.number().int().positive().parse(data.beforeRevision) });
      if (request.operation === "datasetVersion") return datasets.version(data.id, z.number().int().positive().parse(data.revision));
      if (request.operation === "beginDatasetVersion") return datasets.beginVersion(data.id, z.object({ operationId: Id, expectedRevision: z.number().int().positive() }).strict().parse(data.request));
      if (request.operation === "validateDataset") return datasets.validate(data.id, z.number().int().positive().parse(data.expectedRevision));
      return datasets.publish(data.id, DatasetWorkspacePublishSchema.parse(data.request));
    }
    if (request.operation === "prepareHarness") return experiments.prepareHarness(PrepareHarnessExperimentSchema.parse(request.value));
    if (request.operation === "run") { const data = RunExperimentSchema.parse(request.value); assertProject(data.request.project); if (data.sourceExperimentId) await ownedExecution(data.sourceExperimentId); return experiments.run(data); }
    if (request.operation === "score") { const data = ExperimentScoringRequestSchema.parse(request.value); if(data.executionKind === "recorded_evidence") await ownedRecorded(data.execution.id); else if(data.executionKind==="weight_space")await ownedWeightSpace(data.execution.id); else await ownedExecution(data.execution.id); return experiments.score(data); }
    if (request.operation === "compare") {
      const data = z.object({ baselineId: Id, candidateId: Id }).parse(request.value);
      await Promise.all([data.baselineId, data.candidateId].map(id => id.startsWith("score_") ? ownedPass(id) : ownedExecution(id)));
      return experiments.compare(data.baselineId, data.candidateId);
    }
    const data = Identity.parse(request.value);
    if (["pass", "passResult", "cancelPass"].includes(request.operation)) { const result = await ownedPass(data.id); return request.operation === "pass" ? result : request.operation === "passResult" ? experiments.scoringResult(data.id) : experiments.cancelScoringPass(data.id); }
    if(request.operation === "passes" && data.executionKind === "recorded_evidence") {
      await ownedRecorded(data.id); return experiments.scoringPasses(data.id,{executionKind:"recorded_evidence",afterId:typeof data.afterId==="string"?data.afterId:undefined});
    }
    if(request.operation==="passes"&&data.executionKind==="weight_space"){
      await ownedWeightSpace(data.id);return experiments.scoringPasses(data.id,{executionKind:"weight_space",afterId:typeof data.afterId==="string"?data.afterId:undefined});
    }
    const result = await ownedExecution(data.id);
    if (request.operation === "experiment") return result;
    if (request.operation === "result") return experiments.result(data.id);
    if (request.operation === "cancel") return experiments.cancel(data.id);
    if (request.operation === "duplicate") return experiments.duplicate(data.id, Id.parse(data.operationId));
    if (request.operation === "passes") return experiments.scoringPasses(data.id, { afterId: typeof data.afterId === "string" ? data.afterId : undefined });
    throw new Error("Unsupported evaluation operation.");
  }
}
