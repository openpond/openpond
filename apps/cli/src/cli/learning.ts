import { hostedProjectDestination } from "./hosted-project-destination";
import { hostedCliFetch } from "./common/hosted-cli-fetch";
import { projectSubmissionReceipts, readProjectSubmissionFile } from "./project-submission-receipt";
import {
  OpenPondLearningClient,
  LearningCommandSchema,
  LearningBatchPublicationSchema,
  LearningResourceKindSchema,
  assertLearningRequestJson,
  type LearningCommand,
} from "openpond-sdk/learning";
import { hostedTrainingAccount } from "./hosted-training-account";
import { optionString } from "./common/options";
import { executeLearningCliBatch } from "./learning-batch";

/** Operator-facing access to the existing canonical learning owner. Commands
 * are strict public SDK requests, with no second login or private HTTP client. */
export async function runLearningCommand(
  options: Record<string, string | boolean>,
  rest: string[],
) {
  const [action, kind, id] = rest;
  if (action === "schema") {
    if (rest.length > 2) throw new Error("Use learning schema [public-schema-name].");
    return (await import("./request-schemas")).runRequestSchemaCommand("learning", kind);
  }
  if (!action || !["get", "list", "command", "batch", "publish-batch"].includes(action) || rest.length > 3)
    throw new Error(
      "Use learning <get|list> <kind> [id] or learning <command|batch|publish-batch> --input-file <path>, with --team-id.",
    );
  const { context, baseUrl, teamId } = await hostedTrainingAccount(options);
  const send: typeof fetch = (url, init) => hostedCliFetch(url, {
    ...init,
    signal: init?.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(60000)])
      : AbortSignal.timeout(60000),
  });
  const access = {
    baseUrl,
    apiKey: context.token,
    scope: teamId,
    fetch: send,
  };
  const client = new OpenPondLearningClient(access);
  let result: unknown;
  if (action === "get" || action === "list") {
    const resource = LearningResourceKindSchema.parse(kind);
    if (action === "get") {
      if (!id) throw new Error("Select a learning resource ID.");
      const revision = optionString(options, "revision");
      result = await client.get(resource, id, revision ? Number(revision) : undefined);
    } else {
      if (id) throw new Error("List accepts a resource kind, with --after-id for pagination.");
      result = await client.list(resource, {
        limit: Number(optionString(options, "limit") || "30"),
        ...(optionString(options, "afterId") ? { afterId: optionString(options, "afterId") } : {}),
        ...(optionString(options, "parentId")
          ? { parentId: optionString(options, "parentId") }
          : {}),
        ...(optionString(options, "status") ? { status: optionString(options, "status") } : {}),
      });
    }
  } else {
    if (kind || id)
      throw new Error(
        "This action takes --input-file rather than positional resource identifiers.",
      );
    const path = optionString(options, "inputFile");
    if (!path) throw new Error("Select --input-file <absolute-json-path>.");
    const { value, source } = await readProjectSubmissionFile(path, 16 * 1024 * 1024);
    assertLearningRequestJson(value);
    const projectId = await hostedProjectDestination({ baseUrl, teamId, file: path, explicit: optionString(options, "project") });
    const begin = projectSubmissionReceipts({ ...access, teamId });
    const command = async (input: LearningCommand) => {
      if (!submitsGrader(input)) return client.command(input);
      const receipt = begin({ operation: "grader-submit", operationId: input.operationId, request: input, source, projectId });
      const result = await new OpenPondLearningClient({ ...access, fetch: receipt.fetch }).command(input);
      await receipt.verify(result.resources.flatMap(resource => {
        const published = resource.schemaVersion === "openpond.rewardRelease.v1";
        const draft = input.action === "save_draft" && "targetKind" in resource && resource.targetKind === "reward";
        return published || draft ? [{ kind: "grader", id: resource.id, revision: resource.revision,
          contentHash: resource.contentHash, status: published ? "published" : "saved" }] : [];
      }));
      return result;
    };
    if (action === "batch") {
      const batch = await executeLearningCliBatch({ get: client.get.bind(client), command }, value, Number(optionString(options, "concurrency") || "1"));
      result = batch;
      if (!batch.ok) process.exitCode = 1;
    } else if (action === "command") {
      result = await command(LearningCommandSchema.parse(value));
    } else {
      const input = LearningBatchPublicationSchema.parse(value);
      const receipt = begin({ operation: "learning-batch-publish", operationId: JSON.stringify([input.batchId, input.modelProjectId]),
        request: input, source, projectId });
      const published = await new OpenPondLearningClient({ ...access, fetch: receipt.fetch }).publishBatch(input);
      await receipt.verify([{ kind: "dataset", id: published.tasksetId, revision: published.revision,
        contentHash: published.contentHash, status: "published" }]);
      result = published;
    }
  }
  console.log(JSON.stringify(result, null, 2));
}

function submitsGrader(command: LearningCommand) {
  switch (command.action) {
    case "save_draft": return command.draft.targetKind === "reward";
    case "publish_checked_reward": return true;
    case "publish": return command.kind === "reward";
    case "publish_resources": return command.resources.some(resource => resource.kind === "reward");
    default: return false;
  }
}
