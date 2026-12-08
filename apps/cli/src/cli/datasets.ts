import { beginDatasetUpload } from "./dataset-upload-receipt";
import { hostedProjectDestination } from "./hosted-project-destination";
import { projectSubmissionReceipts, readProjectSubmissionFile } from "./project-submission-receipt";
import { stagedDatasetImportSources } from "./dataset-import-source";
import { hostedCliFetch } from "./common/hosted-cli-fetch";
import { loadOpenPondAccountContext } from "@openpond/runtime";
import { captureTasksetDraftWorkspace } from "@openpond/taskset-sdk";
import { DatasetPopulationQuerySchema, DatasetTaskAppendRequestSchema, DatasetWorkspaceWriteSchema, FinishDatasetImportSchema, OpenPondDatasetImportClient, OpenPondDatasetPopulationClient, OpenPondDatasetWorkspaceClient, compileTasksetDraftWorkspace, type DatasetWorkspaceReceipt } from "openpond-sdk/dataset-workspaces";
import { loadConfig } from "../config";
import { ensureApiKey, optionString, resolveAccountOption, resolveApiBaseUrlOption, resolveBaseUrlOption, resolveBaseUrl, parseBooleanOption } from "./common";
import { DATASET_PREPARATION_USAGE, runDatasetPreparationCommand } from "./datasets-preparation";
import { runLocalDatasetsCommand } from "./datasets-local";
import { isDatasetTransferAction, runDatasetTransferCommand } from "./datasets-transfer";
import { isDatasetVersionAction, runDatasetVersionCommand } from "./datasets-versions";
import { attachHostedTrainingToChat } from "./training-chat-attachment";
import { readFile, stat } from "node:fs/promises";

async function datasetCredential(options: Record<string, string | boolean>, baseUrl: string) {
  const account = resolveAccountOption(options);
  const accountBase = resolveBaseUrlOption(options);
  const context = await loadOpenPondAccountContext(account, accountBase);
  if ((account || accountBase) && (!context.account || !context.token))
    throw new Error("Select a signed-in account with --account for the requested API origin.");
  const matchingToken = context.account && new URL(context.apiBaseUrl).origin === new URL(baseUrl).origin
    ? context.token : null;
  if ((account || accountBase) && !matchingToken)
    throw new Error("The API URL must match the selected account's API origin.");
  let apiKey = account || accountBase ? matchingToken : process.env.OPENPOND_API_KEY?.trim() || matchingToken;
  if (!apiKey) {
    if (context.account) throw new Error("Select an account for the requested API origin or supply an API key for that origin.");
    if (new URL(context.apiBaseUrl).origin !== new URL(baseUrl).origin)
      throw new Error("Select credentials for the requested API origin.");
    const config = await loadConfig();
    apiKey = await ensureApiKey(config, resolveBaseUrl(config));
  }
  return apiKey;
}

export async function runDatasetsCommand(options: Record<string, string | boolean>, rest: string[]) {
  if (parseBooleanOption(options.local)) return runLocalDatasetsCommand(options,rest);
  const [action, id] = rest;
  const teamId = optionString(options, "team"); const baseUrl = resolveApiBaseUrlOption(options);
  if (action === "preparation") {
    if (!teamId || !baseUrl) throw new Error(`usage: ${DATASET_PREPARATION_USAGE}`);
    const client = new OpenPondDatasetWorkspaceClient({ teamId, baseUrl, fetch: hostedCliFetch, apiKey: await datasetCredential(options, baseUrl) });
    return runDatasetPreparationCommand(client.preparations, options, rest.slice(1));
  }
  if (action === "add-task" || action === "population" || isDatasetTransferAction(action) || isDatasetVersionAction(action)) {
    if (!teamId || !baseUrl || rest.length > 2)
      throw new Error("Use --team and --api-base-url with hosted dataset commands.");
    const apiKey = await datasetCredential(options, baseUrl);
    if (action === "add-task") {
      const file = optionString(options, "inputFile");
      const operationId = optionString(options, "operationId");
      if (!id || !file || !operationId)
        throw new Error("Add task requires a Dataset ID, --input-file and a stable --operation-id.");
      const source = await stat(file);
      if (!source.isFile() || source.size > 128 * 1024)
        throw new Error("Provide a regular task JSON file of at most 128 KiB.");
      const request = DatasetTaskAppendRequestSchema.parse({
        schemaVersion: "openpond.datasetTaskAppend.v1",
        operationId,
        task: JSON.parse(await readFile(file, "utf8")),
      });
      const client = new OpenPondDatasetWorkspaceClient({ teamId, baseUrl, fetch: hostedCliFetch, apiKey });
      const receipt = await client.addTask(id, request.task, { idempotencyKey: request.operationId });
      console.log(JSON.stringify(receipt, null, 2));
      return;
    }
    if (action === "population") {
      const revision = optionString(options, "versionRevision");
      const contentHash = optionString(options, "packageHash");
      const limit = optionString(options, "limit");
      if (!id || !revision || !contentHash)
        throw new Error("Provide the dataset ID, --version-revision and --package-hash from the published version.");
      const query = DatasetPopulationQuerySchema.parse({
        release: { id, revision: Number(revision), contentHash },
        view: optionString(options, "view") || undefined,
        afterId: optionString(options, "cursor") || undefined,
        limit: limit ? Number(limit) : undefined,
      });
      const client = new OpenPondDatasetPopulationClient({ teamId, baseUrl, fetch: hostedCliFetch, apiKey });
      console.log(JSON.stringify(await client.read(query), null, 2));
      return;
    }
    if (isDatasetVersionAction(action)) {
      const client = new OpenPondDatasetWorkspaceClient({ teamId, baseUrl, fetch: hostedCliFetch, apiKey });
      console.log(JSON.stringify(await runDatasetVersionCommand(client, action, id, options), null, 2));
      return;
    }
    const access = { teamId, baseUrl, apiKey, fetch: hostedCliFetch };
    const result = action === "upload-finish"
      ? await finishDatasetImport(access, id, options)
      : await runDatasetTransferCommand(new OpenPondDatasetImportClient(access), action, id, options, access);
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (!teamId || !baseUrl || !action || rest.length > 2 || !["upload", "save", "read", "list", "validate", "publish"].includes(action))
    throw new Error("usage: datasets <upload|save|read|list|validate|publish> [folder|id] --team <id> --api-base-url <origin> [--input-file <path>] [--operation-id <id>] [--expected-revision <n>] [--publish] [--project <id>]");
  const apiKey = await datasetCredential(options, baseUrl);
  const client = new OpenPondDatasetWorkspaceClient({ teamId, baseUrl, fetch: hostedCliFetch, apiKey });
  const attachPublication = async ({ datasetId, publication }: DatasetWorkspaceReceipt) => {
    if (publication) await attachHostedTrainingToChat({ teamId, apiOrigin: new URL(baseUrl).origin,
      projectResource: { kind: "dataset", id: datasetId, release: publication.release } });
  };
  const operationId = optionString(options, "operationId");
  let result: unknown;
  if (action === "save") {
    const file = optionString(options, "inputFile");
    if (id || !file) throw new Error("Save requires --input-file containing the complete Dataset workspace write request, including its operationId and expectedRevision.");
    const { value, source } = await readProjectSubmissionFile(file, 64 * 1024 * 1024);
    const input = DatasetWorkspaceWriteSchema.parse(value);
    const explicit = optionString(options, "project");
    if (explicit && input.originProjectId && explicit !== input.originProjectId)
      throw new Error("The requested project differs from the dataset origin.");
    const originProjectId = input.expectedRevision === 0
      ? await hostedProjectDestination({ baseUrl, teamId, file, explicit: explicit || input.originProjectId })
      : explicit || input.originProjectId;
    const request = { ...input, ...(originProjectId ? { originProjectId } : {}) };
    const receipt = projectSubmissionReceipts({ teamId, baseUrl, apiKey, fetch: hostedCliFetch })({
      operation: "dataset-save", operationId: input.operationId, request, source, projectId: originProjectId,
    });
    const { receipt: saved, destinationProjectId } = await client.saveWithDestination(request);
    await receipt.verify([{ kind: "dataset", id: saved.datasetId, revision: saved.revision,
      contentHash: saved.workspace.contentHash, status: "saved" }], async () => destinationProjectId ?? saved.originProjectId);
    result = saved;
  } else if (action === "list") {
    if (id) throw new Error("List does not accept a dataset id.");
    result = await client.list({ cursor: optionString(options, "cursor") || undefined });
  } else {
    if (!id) throw new Error(`${action} requires a ${action === "upload" ? "folder" : "dataset id"}.`);
    if (action === "read") result = await client.get(id);
    else if (action === "upload") {
      if (!operationId || operationId.length > 220) throw new Error("Upload requires a stable --operation-id of at most 220 characters. Reuse it after an uncertain response.");
      const revision = optionString(options, "expectedRevision");
      const expectedRevision = revision ? Number(revision) : 0;
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error("Expected revision must be a nonnegative integer.");
      const explicit = optionString(options, "project");
      const originProjectId = expectedRevision === 0
        ? await hostedProjectDestination({ baseUrl, teamId, directory: id, explicit })
        : explicit;
      const captured = await captureTasksetDraftWorkspace({ directory: id, teamId, expectedRevision, datasetId: optionString(options, "datasetId") || undefined });
      const compiled = compileTasksetDraftWorkspace({ workspace: captured.workspace, preparation: null, adapterId: "openpond-hosted-taskset-authoring-v1", now: captured.workspace.draft.updatedAt });
      const record = await beginDatasetUpload({
        apiOrigin: new URL(baseUrl).origin, teamId, operationId, directory: id,
        requestedProjectId: originProjectId ?? null, expectedRevision,
        datasetId: captured.workspace.draft.id, sourceHash: captured.sourceHash,
        workspaceHash: captured.workspace.contentHash, packageHash: compiled.contentHash,
      }, apiKey);
      const saved = await client.save({ operationId: `${operationId}:save`, expectedRevision, workspace: captured.workspace,
        ...(originProjectId ? { originProjectId } : {}) });
      record(saved);
      const current = await client.get(saved.datasetId);
      if (current.workspace.draft.status === "draft") {
        const validation = await client.validate(saved.datasetId, saved.revision);
        if (validation.workspaceHash !== captured.workspace.contentHash || validation.packageHash !== compiled.contentHash)
          throw new Error("Hosted validation differs from the captured folder bytes.");
      } else if (current.publication?.packageHash !== compiled.contentHash) throw new Error("This dataset was changed after the upload receipt. Read the current version before continuing.");
      const receipt = parseBooleanOption(options.publish) ? await client.publish(saved.datasetId, {
        operationId: `${operationId}:publish`, expectedRevision: saved.revision, workspaceHash: saved.workspace.contentHash, packageHash: compiled.contentHash,
      }) : saved;
      if (receipt !== saved) {
        record(receipt);
        await attachPublication(receipt);
      }
      result = { teamId, originProjectId: receipt.originProjectId, datasetId: receipt.datasetId, revision: receipt.revision, status: receipt.workspace.draft.status,
        operationId, capturedBytes: captured.capturedBytes, sourceHash: captured.sourceHash, sourceFiles: captured.sourceFiles,
        workspaceHash: saved.workspace.contentHash, packageHash: compiled.contentHash, publication: receipt.publication };
    } else {
      const expectedRevision = Number(optionString(options, "expectedRevision"));
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision <= 0) throw new Error(`${action} requires --expected-revision with the retained dataset revision.`);
      if (action === "validate") result = await client.validate(id, expectedRevision);
      else {
        if (!operationId) throw new Error("Publish requires a stable --operation-id.");
        const workspaceHash = optionString(options, "workspaceHash"); const packageHash = optionString(options, "packageHash");
        if (!workspaceHash || !packageHash) throw new Error("Publish requires --workspace-hash and --package-hash from the retained validation receipt. Keep these pins and the operation id unchanged on retry.");
        const published = await client.publish(id, { operationId, expectedRevision, workspaceHash, packageHash });
        await attachPublication(published);
        result = published;
      }
    }
  }
  console.log(JSON.stringify(result, null, 2));
}

async function finishDatasetImport(
  access: { baseUrl: string; teamId: string; apiKey: string; fetch: typeof fetch },
  importId: string | undefined,
  options: Record<string, string | boolean>,
) {
  const file = optionString(options, "inputFile");
  if (!importId || !file) throw new Error("Provide an import ID and --input-file containing the pinned finish request.");
  const { value, source } = await readProjectSubmissionFile(file, 4_096);
  const request = FinishDatasetImportSchema.parse(value);
  const explicit = optionString(options, "project");
  if (explicit && request.originProjectId && explicit !== request.originProjectId)
    throw new Error("The requested project differs from the dataset origin.");
  const { baseUrl, teamId } = access;
  const staged = stagedDatasetImportSources(access).read(importId);
  const requestedProject = explicit || request.originProjectId;
  if (staged?.projectId && requestedProject && staged.projectId !== requestedProject)
    throw new Error("The requested Project differs from the staged Dataset source. Restore the original destination to finish this import.");
  const projectId = await hostedProjectDestination({ baseUrl, teamId, file, explicit: requestedProject ?? staged?.projectId });
  const receipt = projectSubmissionReceipts(access)({
    operation: "dataset-import-finish", operationId: `${importId}:${request.operationId}`,
    request, source, projectId,
    ...(staged ? { uploadedSource: { path: staged.path, contentHash: staged.contentHash } } : {}),
  });
  const satisfied = await new OpenPondDatasetImportClient({ ...access, fetch: receipt.fetch }).finish(importId, request);
  await receipt.verify([{ kind: "dataset", id: satisfied.datasetId, revision: satisfied.revision,
    contentHash: satisfied.workspaceHash, status: "saved" }], async () =>
    (await new OpenPondDatasetWorkspaceClient(access).get(satisfied.datasetId)).originProjectId);
  return satisfied;
}
