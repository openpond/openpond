import { z } from "zod";
import {
  assertLearningContentHash, AuthoringDraftSchema, compileRewardAuthoring, compileRewardFixtures,
  learningRef, LearningJsonObjectSchema, LearningRevisionRefSchema, RewardCheckRunSchema,
  sameLearningRef, type RewardCheckRun,
} from "@openpond/evals/learning";
import { RewardBindingSchema, RewardReleaseSchema } from "@openpond/evals/rewards";
import { DEFAULT_API_BASE_URL } from "./endpoints.js";
import { OpenPondLearningClient } from "./learning-client.js";
import { HostedModelProjectSummarySchema } from "./model-projects.js";
import { canonicalJson, canonicalSha256, MODEL_PROJECT_API_RESPONSE_MAX_BYTES, OpenPondProtocolError, readBoundedJsonResponse } from "./protocol.js";
import { HostedModelSetupError } from "./hosted-model-setup-client.js";

const id = z.string().trim().min(1).max(500);
const judgeSchema = z.strictObject({ id, model: id, rubric: z.string().trim().min(1).max(20_000) });
const fixture = z.strictObject({
  input: LearningJsonObjectSchema,
  output: z.union([z.string().max(100_000), LearningJsonObjectSchema]),
  pass: z.boolean(),
});
const checkSchema = z.strictObject({
  examples: z.array(fixture).min(2).max(50).refine(examples =>
    examples.some(item => item.pass) && examples.some(item => !item.pass), "Include a passing and a failing example."),
  maxSpendUsd: z.number().positive().max(1_000),
});
const checkedGrader = LearningRevisionRefSchema.extend({ origin: z.url(), teamId: id }).strict();
export type CheckedGrader = z.infer<typeof checkedGrader>;
export type JudgeGrader = z.input<typeof judgeSchema>;
export type JudgeCheckInput = z.input<typeof checkSchema> & { signal?: AbortSignal };

export class JudgeCheckError extends Error {
  constructor(readonly check: RewardCheckRun) {
    super(check.failure || "The grader did not classify the labeled examples as expected.");
    this.name = "JudgeCheckError";
  }
}

export function createHostedGraders(options: {
  apiKey: string; baseUrl?: string; fetch?: typeof fetch;
  resolveTeam: () => Promise<string>;
}) {
  const origin = new URL(options.baseUrl ?? DEFAULT_API_BASE_URL).origin;

  function judge(definition: JudgeGrader) {
    const config = judgeSchema.parse(definition);
    return {
      async check({ signal, ...value }: JudgeCheckInput): Promise<CheckedGrader> {
        const { examples, maxSpendUsd } = checkSchema.parse(value);
        signal?.throwIfAborted();
        const teamId = await options.resolveTeam();
        const learning = new OpenPondLearningClient({ ...options, scope: teamId, baseUrl: origin });
        const fields = {
          name: config.id, kind: "model_judge" as const, rubric: config.rubric,
          description: "", fields: "", outputField: "", expectedField: "", expectedValue: "",
          schema: "", reference: "", events: "", code: "", exportName: "", timeout: "",
          modelRevision: "", temperature: "0", reviewerRole: "", learnedId: "",
          learnedHash: "", inputContract: "", minimum: "0", maximum: "1",
          providerId: "openpond", modelId: config.model,
          fixtures: examples.map(({ input, output, pass }, index) => ({
            id: `example-${index + 1}`, name: `Example ${index + 1}`,
            input: canonicalJson(input),
            output: canonicalJson(typeof output === "string" ? { text: output } : output),
            expectedOutput: "", evaluatorContext: "", artifactRefs: [], runtimeEventRefs: [], infrastructureError: "",
            expectedStatus: "scored" as const, minimumScore: "0", maximumScore: "1",
            expectedPassed: pass ? "true" as const : "false" as const,
          })),
        };
        compileRewardFixtures(fields.fixtures);
        compileRewardAuthoring({ id: config.id, fields, base: null });
        const draftHash = await canonicalSha256([config.id, fields]);
        const saved = await learning.command({
          action: "save_draft", operationId: `judge-draft:${draftHash}`, expectedRevision: 0,
          draft: {
            id: `sdk-judge-${draftHash}`, targetKind: "reward", targetId: config.id, baseRelease: null,
            editorVersion: "openpond.modelsEditor.v1", fields,
          },
        }, { signal });
        const draft = AuthoringDraftSchema.parse(saved.resources[0]);
        assertLearningContentHash(draft);
        if (draft.id !== `sdk-judge-${draftHash}` || draft.targetId !== config.id || draft.targetKind !== "reward")
          throw new OpenPondProtocolError("judge_draft_mismatch", "The saved judge differs from this definition.");
        const draftReference = learningRef(draft);
        const latest = await learning.get("draft", draft.id, undefined, { signal });
        if (latest.status === "published" && latest.publishedRelease) {
          const reward = await learning.get("reward", latest.publishedRelease.id, latest.publishedRelease.revision, { signal });
          assertLearningContentHash(reward);
          if (!sameLearningRef(learningRef(reward), latest.publishedRelease) ||
              reward.id !== config.id || reward.implementation.kind !== "model_judge" ||
              reward.implementation.calibrationStatus !== "passed") {
            throw new OpenPondProtocolError("judge_publication_mismatch", "The retained grader differs from the checked judge.");
          }
          return { ...learningRef(reward), origin, teamId };
        }
        const queueHash = await canonicalSha256([draftReference, maxSpendUsd]);
        const timeoutMs = 300_000;
        const queued = await learning.command({
          action: "queue_reward_check", operationId: `judge-check:${queueHash}`,
          draft: draftReference, maximumSpendUsd: maxSpendUsd, timeoutMs,
        }, { signal });
        let check = RewardCheckRunSchema.parse(queued.resources[0]);
        const checkId = check.id;
        const deadline = Date.now() + timeoutMs;
        while (true) {
          if (check.id !== checkId || !sameLearningRef(check.draft, draftReference) || check.maximumSpendUsd !== maxSpendUsd)
            throw new OpenPondProtocolError("judge_check_mismatch", "The fixture check differs from this request.");
          if (check.status === "completed" && check.matchesExpectations) break;
          if (["completed", "failed", "cancelled"].includes(check.status) || Date.now() >= deadline)
            throw new JudgeCheckError(check);
          signal?.throwIfAborted();
          await new Promise(resolve => setTimeout(resolve, 1000));
          check = await learning.get("reward_check", checkId, undefined, { signal });
        }
        const published = await learning.command({
          action: "publish_checked_reward", operationId: `judge-publish:${queueHash}`,
          draft: draftReference, checkId, checkRevision: check.revision,
        }, { signal });
        const reward = RewardReleaseSchema.parse(published.resources.find(resource =>
          resource.schemaVersion === "openpond.rewardRelease.v1"));
        assertLearningContentHash(reward);
        if (reward.id !== config.id || reward.implementation.kind !== "model_judge" ||
            reward.implementation.calibrationStatus !== "passed" || reward.calibrationCheckRef?.id !== checkId) {
          throw new OpenPondProtocolError("judge_publication_mismatch", "The published grader differs from the checked judge.");
        }
        return { ...learningRef(reward), origin, teamId };
      },
    };
  }

  /** Publish a stable single-grader binding for a new Model setup. */
  async function bind(grader: CheckedGrader) {
    const { origin: checkedOrigin, teamId, ...reward } = checkedGrader.parse(grader);
    if (checkedOrigin !== origin || await options.resolveTeam() !== teamId)
      throw new OpenPondProtocolError("grader_scope_mismatch", "The checked grader belongs to a different origin or workspace.");
    const learning = new OpenPondLearningClient({ ...options, scope: teamId, baseUrl: origin });
    const published = await learning.get("reward", reward.id, reward.revision);
    assertLearningContentHash(published);
    if (!sameLearningRef(learningRef(published), reward) ||
        published.implementation.kind !== "model_judge" || published.implementation.calibrationStatus !== "passed") {
      throw new OpenPondProtocolError("grader_binding_unchecked", "Publish a checked grader before creating its binding.");
    }
    const bindingKey = await canonicalSha256(reward);
    const bindingId = `sdk-binding-${bindingKey}`;
    const response = await learning.command({
      action: "publish", operationId: `sdk-binding:${bindingKey}`, kind: "binding", expectedRevision: 0,
      content: {
        schemaVersion: "openpond.rewardBinding.v1", id: bindingId, revision: 1,
        sources: [{
          graderId: `sdk-grader-${bindingKey}`, reward, role: "training",
          normalization: { kind: "identity" }, weight: 1, required: true, hardGate: false, privileged: true, fixtureRefs: [],
        }],
        aggregation: "weighted_mean", unscorable: "exclude_optional_require_all_required",
      },
    });
    const binding = RewardBindingSchema.parse(response.resources[0]);
    assertLearningContentHash(binding);
    if (binding.id !== bindingId || binding.revision !== 1 || binding.sources.length !== 1 ||
        !sameLearningRef(binding.sources[0]!.reward, reward)) {
      throw new OpenPondProtocolError("grader_binding_mismatch", "The binding returned a different grader.");
    }
    return learningRef(binding);
  }

  async function addGrader(modelProjectId: string, grader: CheckedGrader) {
    const { origin: checkedOrigin, teamId, ...candidateReward } = checkedGrader.parse(grader);
    if (checkedOrigin !== origin || await options.resolveTeam() !== teamId)
      throw new OpenPondProtocolError("grader_scope_mismatch", "The checked grader belongs to a different origin or workspace.");
    const response = await (options.fetch ?? fetch)(`${origin}/v1/model-projects/configuration/attach-grader`, {
      method: "POST", redirect: "error",
      headers: { authorization: `Bearer ${options.apiKey}`, "x-openpond-team-id": teamId, "content-type": "application/json" },
      body: JSON.stringify({ schemaVersion: "openpond.hostedModelRewardAttachment.v1", modelProjectId: id.parse(modelProjectId), candidateReward }),
    });
    const body = await readBoundedJsonResponse(response, MODEL_PROJECT_API_RESPONSE_MAX_BYTES, "Model grader attachment");
    if (!response.ok) {
      const error = z.object({ code: z.string(), message: z.string() }).parse(body);
      throw new HostedModelSetupError(response.status, error.code, error.message);
    }
    const result = z.strictObject({ project: HostedModelProjectSummarySchema, binding: RewardBindingSchema }).parse(body);
    assertLearningContentHash(result.binding);
    if (result.project.teamId !== teamId || result.project.portableProjectId !== modelProjectId ||
      !result.project.trainingSetup.rewardBindingRef ||
      !sameLearningRef(result.project.trainingSetup.rewardBindingRef, learningRef(result.binding)) ||
      !result.binding.sources.some(source => sameLearningRef(source.reward, candidateReward))) {
      throw new OpenPondProtocolError("grader_attachment_mismatch", "The Model grader receipt differs from this request.");
    }
    return result;
  }

  return { judge, bind, addGrader };
}
