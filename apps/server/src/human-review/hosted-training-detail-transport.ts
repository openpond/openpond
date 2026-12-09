import {ModelArchitectureRequestSchema,ArchitectureInventoryRequestSchema} from "openpond-sdk/training";
import { ModelProjectImmutableRefSchema } from "openpond-sdk/model-projects";
import {
  AlphaEditModelServingControlRequestSchema,
  DecisionModelServingControlRequestSchema,
  EngramModelServingControlRequestSchema,
  NeuronTrainingModelServingControlRequestSchema,
  WeightSpaceModelServingControlRequestSchema,
  SteeringModelServingControlRequestSchema,
} from "openpond-sdk/training";
import { OpenPondTrainingProjectClient, OpenPondTrainingProjectError } from "openpond-sdk/training-projects";
import { RunFeedbackTargetSchema } from "@openpond/contracts";
import { contentHash } from "@openpond/harness";
import { z } from "zod";
import { HostedDecisionExecutionError } from "../training/hosted-decision-executions.js";
import { createHostedTrainingRunDetail } from "../training/hosted-training-run-detail.js";
import { validateReviewedEvaluationCommand } from "../training/reviewed-evaluation-operation.js";
import type { createTrainingApi } from "../training/training-api.js";
import type { SqliteStore } from "../store/store.js";
import type { createCurrentWorkspaceIdentity } from "./current-workspace-identity.js";
import { DesktopCatalogAccessError } from "../training/desktop-catalog-cache.js";

/** Hosted run and saved-model reads and controls retain the active account at I/O. */
export function createHostedTrainingDetailTransport(deps: {
  store: SqliteStore;
  actorId: () => Promise<string>;
  teamId: () => Promise<string>;
  resolveAccess: () => Promise<{ apiBaseUrl: string; token: string }>;
  catalogAccess?: ReturnType<typeof createCurrentWorkspaceIdentity>["catalogAccess"];
  trainingRequest: ReturnType<typeof createTrainingApi>["request"];
}): ReturnType<typeof createTrainingApi>["request"] {
  async function requireProjectRun(access: Awaited<ReturnType<NonNullable<typeof deps.catalogAccess>>>,
    projectId: string, jobId: string, signal?: AbortSignal) {
    const client = new OpenPondTrainingProjectClient({
      baseUrl: access.apiBaseUrl, apiKey: access.token, teamId: access.teamId,
    });
    const project = await client.get(projectId, signal);
    if (!project.content.resources.some(link => link.kind === "training_run" && link.resourceId === jobId)) {
      throw new OpenPondTrainingProjectError(404, "This training run is unavailable in the selected Project.");
    }
  }

  return async (action, payload, requestUrl, signal) => {
    if (action === "hosted_model_architecture" || action === "hosted_architecture_outputs") {
      const query = action === "hosted_model_architecture" ? ModelArchitectureRequestSchema.parse(payload) : ArchitectureInventoryRequestSchema.parse(payload);
      const access = await deps.catalogAccess?.();
      if (!access || query.teamId !== access.teamId) throw new DesktopCatalogAccessError();
      const detail = createHostedTrainingRunDetail({
        ...access, access, signal,
        currentIdentity: async () => await access.isCurrent(false) ? { ...access, apiOrigin: access.apiBaseUrl } : null,
      });
      const graph = "subject" in query ? await detail.architecture(query) : await detail.architectureOutputs(query);
      if (!await access.isCurrent(true)) throw new DesktopCatalogAccessError();
      return graph;
    }
    if (action === "hosted_training_logs" && deps.catalogAccess) {
      const body = z.object({
        teamId: z.string().min(1),
        jobId: z.string().min(1).max(200),
        projectId: z.string().trim().min(1).max(240).optional(),
        expected: z.object({
          manifestHash: z.string().regex(/^[a-f0-9]{64}$/),
          modelProjectId: z.string().min(1).max(240),
        }).strict().optional(),
      }).strict().parse(payload);
      const access = await deps.catalogAccess();
      if (body.teamId !== access.teamId) throw new DesktopCatalogAccessError();
      if (body.projectId) await requireProjectRun(access, body.projectId, body.jobId, signal);
      const detail = createHostedTrainingRunDetail({
        ...access, access, signal,
        currentIdentity: async () => await access.isCurrent(false) ? { ...access, apiOrigin: access.apiBaseUrl } : null,
      });
      const entries = await detail.logs(body.jobId, body.expected);
      if (!await access.isCurrent(true)) throw new DesktopCatalogAccessError();
      return entries;
    }
    if (action === "hosted_model_serving_status") {
      const body = z.object({ teamId: z.string().min(1), actorId: z.string().min(1), apiOrigin: z.url() }).strict().parse(payload);
      const [teamId, actorId, access] = await Promise.all([deps.teamId(), deps.actorId(), deps.resolveAccess()]);
      if (body.teamId !== teamId || body.actorId !== actorId || body.apiOrigin !== new URL(access.apiBaseUrl).origin)
        throw new Error("The active workspace changed. Reload serving status.");
      return createHostedTrainingRunDetail({
        teamId, actorId, access,
        currentIdentity: async () => {
          const [currentTeamId, currentActorId, currentAccess] = await Promise.all([deps.teamId(), deps.actorId(), deps.resolveAccess()]);
          return { teamId: currentTeamId, actorId: currentActorId, apiOrigin: currentAccess.apiBaseUrl, token: currentAccess.token };
        },
      }).modelServingStatus();
    }
    if (action === "hosted_training_model_serving_control") {
      const body = z
        .object({
          teamId: z.string().min(1),
          modelProjectId: z.string().min(1).max(240),
          command: z.unknown(),
          audience: z.literal("workspace").optional(),
          review: z
            .object({
              intentHash: z.string().regex(/^[a-f0-9]{64}$/),
              projectId: z.string().min(1).max(240).nullable(),
            })
            .strict()
            .optional(),
        })
        .strict()
        .parse(payload);
      const [teamId, actorId, access] = await Promise.all([
        deps.teamId(),
        deps.actorId(),
        deps.resolveAccess(),
      ]);
      if (body.teamId !== teamId)
        throw new Error("The active workspace changed. Reload this Model.");
      const decision = z
        .union([
          DecisionModelServingControlRequestSchema,
          AlphaEditModelServingControlRequestSchema,
          NeuronTrainingModelServingControlRequestSchema,
  WeightSpaceModelServingControlRequestSchema,
        ])
        .safeParse(body.command);
      if (decision.success) {
        if (!body.review)
          throw new HostedDecisionExecutionError(
            "decision_serving_review_required",
            "Recover the original reviewed decision serving control.",
          );
        const projectId = body.review.projectId,
          apiOrigin = new URL(access.apiBaseUrl).origin;
        const command = { modelProjectId: body.modelProjectId, request: decision.data };
        const retained = await deps.store.readPendingEvaluationOperation({
          scopeHash: contentHash({ actorId, apiOrigin, teamId, projectId }),
          action: "training-model-serving-control",
          intentHash: body.review.intentHash,
          id: decision.data.operationId,
        });
        if (
          retained.phase !== "dispatching" ||
          contentHash(retained.command) !== contentHash(command)
        )
          throw new HostedDecisionExecutionError(
            "decision_serving_review_required",
            "Recover the original reviewed decision serving control.",
          );
        validateReviewedEvaluationCommand({
          action: "training-model-serving-control",
          id: decision.data.operationId,
          actorId,
          teamId,
          projectId,
          intent: retained.reviewedIntent,
          command,
        });
      }
      const detail = createHostedTrainingRunDetail({
        teamId,
        actorId,
        access,
        currentIdentity: async () => ({
          teamId: await deps.teamId(),
          actorId: await deps.actorId(),
          apiOrigin: (await deps.resolveAccess()).apiBaseUrl,
        }),
      });
      return AlphaEditModelServingControlRequestSchema.safeParse(body.command).success
        ? detail.controlAlphaEditModelServing(body.modelProjectId, body.command)
        : NeuronTrainingModelServingControlRequestSchema.safeParse(body.command).success
          ? detail.controlNeuronTrainingModelServing(body.modelProjectId, body.command)
        : WeightSpaceModelServingControlRequestSchema.safeParse(body.command).success
          ? detail.controlWeightSpaceModelServing(body.modelProjectId, body.command)
          : DecisionModelServingControlRequestSchema.safeParse(body.command).success
            ? detail.controlDecisionModelServing(body.modelProjectId, body.command)
            : EngramModelServingControlRequestSchema.safeParse(body.command).success
              ? detail.controlEngramModelServing(body.modelProjectId, body.command)
              : SteeringModelServingControlRequestSchema.safeParse(body.command).success
                ? detail.controlSteeringModelServing(body.modelProjectId, body.command)
                : detail.controlModelServing(body.modelProjectId, body.command, body.audience);
    }
    if (action === "hosted_training_model_serving") {
      const body = z
        .object({
          teamId: z.string().min(1),
          modelProjectId: z.string().min(1).max(240),
          versionHash: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .strict()
        .parse(payload);
      const [teamId, actorId, access] = await Promise.all([
        deps.teamId(),
        deps.actorId(),
        deps.resolveAccess(),
      ]);
      if (body.teamId !== teamId)
        throw new Error("The active workspace changed. Reload this Model.");
      return createHostedTrainingRunDetail({
        teamId,
        actorId,
        access,
        currentIdentity: async () => ({
          teamId: await deps.teamId(),
          actorId: await deps.actorId(),
          apiOrigin: (await deps.resolveAccess()).apiBaseUrl,
        }),
      }).savedModelServing(body.modelProjectId, { teamId, versionHash: body.versionHash });
    }
    if (action === "hosted_training_saved_model" || action === "hosted_training_saved_version") {
      const body = z
        .object({
          teamId: z.string().min(1),
          modelProjectId: z.string().min(1).max(240),
          preferActiveServing: z.boolean().optional(),
          versionHash: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
        })
        .strict()
        .parse(payload);
      const [teamId, actorId, access] = await Promise.all([
        deps.teamId(),
        deps.actorId(),
        deps.resolveAccess(),
      ]);
      if (body.teamId !== teamId)
        throw new Error("The active workspace changed. Reload this Model.");
      const detail = createHostedTrainingRunDetail({
        teamId,
        actorId,
        access,
        currentIdentity: async () => ({
          teamId: await deps.teamId(),
          actorId: await deps.actorId(),
          apiOrigin: (await deps.resolveAccess()).apiBaseUrl,
        }),
      });
      return action === "hosted_training_saved_version"
        ? detail.savedVersion(body.modelProjectId, body.versionHash, body.preferActiveServing)
        : detail.savedModel(body.modelProjectId);
    }
    if (
      [
        "hosted_training_detail",
        "hosted_training_result",
        "hosted_training_save_model",
        "hosted_training_flow",
        "hosted_training_summary",
        "hosted_training_logs",
        "hosted_training_feedback",
        "hosted_training_evaluation_tasks",
        "hosted_training_control",
      ].includes(action)
    ) {
      const body = z
        .object({
          teamId: z.string().min(1),
          jobId: z.string().min(1).max(200),
          projectId: z.string().trim().min(1).max(240).optional(),
          includeFlow: z.boolean().optional(),
          feedbackTarget: RunFeedbackTargetSchema.optional(),
          evaluation: ModelProjectImmutableRefSchema.optional(),
          cursor: z.string().regex(/^[1-9]\d{0,3}$/).optional(),
          action: z.enum(["start", "retry", "cancel"]).optional(),
          command: z.unknown().optional(),
        })
        .strict()
        .parse(payload);
      const [teamId, actorId, access] = await Promise.all([
        deps.teamId(),
        deps.actorId(),
        deps.resolveAccess(),
      ]);
      if (body.teamId !== teamId)
        throw new Error("The active workspace changed. Reload this training run.");
      if (body.projectId) {
        const scoped = await deps.catalogAccess?.();
        if (!scoped || scoped.teamId !== teamId || scoped.actorId !== actorId ||
          scoped.token !== access.token || new URL(scoped.apiBaseUrl).origin !== new URL(access.apiBaseUrl).origin) {
          throw new DesktopCatalogAccessError();
        }
        await requireProjectRun(scoped, body.projectId, body.jobId, signal);
        if (!await scoped.isCurrent(true)) throw new DesktopCatalogAccessError();
      }
      const detail = createHostedTrainingRunDetail({
        teamId,
        actorId,
        access,
        signal,
        currentIdentity: async () => ({
          teamId: await deps.teamId(),
          actorId: await deps.actorId(),
          apiOrigin: (await deps.resolveAccess()).apiBaseUrl,
        }),
      });
      if (action === "hosted_training_evaluation_tasks") {
        return detail.evaluationTasks(body.jobId, ModelProjectImmutableRefSchema.parse(body.evaluation), body.cursor);
      }
      return action === "hosted_training_detail"
        ? detail.read(body.jobId, { includeFlow: body.includeFlow })
        : action === "hosted_training_result"
          ? detail.result(body.jobId)
          : action === "hosted_training_save_model"
            ? detail.saveModel(body.jobId, body.command)
            : action === "hosted_training_flow"
              ? detail.readFlow(body.jobId)
              : action === "hosted_training_summary"
                ? detail.summary(body.jobId)
                : action === "hosted_training_logs"
                  ? detail.logs(body.jobId)
                  : action === "hosted_training_feedback"
                    ? detail.feedback(body.jobId, body.feedbackTarget)
                    : detail.control(
                        body.jobId,
                        z.enum(["start", "retry", "cancel"]).parse(body.action),
                        body.command,
                      );
    }
    return deps.trainingRequest(action, payload, requestUrl, signal);
  };
}
