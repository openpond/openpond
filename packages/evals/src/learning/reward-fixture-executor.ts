import { contentHash } from "@openpond/harness";
import type { executeJavaScriptVerifier } from "../javascript-verifier.js";
import { composeBoundRewards, RewardCompositionSchema, type RewardComposition } from "../rewards.js";
import { verifyLearningTextAsset, type LearningTextAsset } from "./assets.js";
import { compileRewardFixture, executeRewardFixture, type RewardCheckRuntime } from "./reward-checks.js";
import { RewardFixtureCleanupPendingError, type RewardFixtureExecutor } from "./reward-check-worker.js";
import type { ModelJudgeRunner } from "../graders.js";

type FixtureExecution = Parameters<RewardFixtureExecutor["execute"]>[0];

export interface RewardFixtureProcessHost {
  /** Authorize the workspace and requester, reserve within the run's budget, and
   * settle only after the exact fixture's private allocation has been cleaned up. */
  execute(input: Pick<FixtureExecution, "scope" | "run" | "fixture" | "signal"> & {
    timeoutMs: number;
    request: ReturnType<typeof compileRewardFixture> & { assets: LearningTextAsset[] };
  }): Promise<RewardComposition>;
  cancel: RewardFixtureExecutor["cancel"];
}

/** The supplied interpreter must settle only after its worker/process exits. */
export function createIsolatedRewardFixtureExecutor(options: {
  runtime: RewardCheckRuntime;
  executeJavaScript: typeof executeJavaScriptVerifier;
  processHost?: RewardFixtureProcessHost;
  createModelJudge?: (input: Parameters<RewardFixtureExecutor["execute"]>[0]) => Promise<ModelJudgeRunner>;
  cancelModelJudge?: RewardFixtureExecutor["cancel"];
}): RewardFixtureExecutor {
  return {
    runtime: options.runtime,
    async execute(input) {
      const implementation = input.reward.implementation;
      if (options.processHost && implementation.kind === "custom_verifier" &&
        implementation.runtime === "sandbox_process" && !input.fixture.infrastructureError) {
        const asset = input.assets.find(asset => asset.id === implementation.verifierRef.id);
        if (!asset) throw new Error("reward_check_source_missing");
        verifyLearningTextAsset(asset, implementation.verifierRef);
        input.signal.throwIfAborted();
        const { scope, run, fixture, signal } = input;
        const request = { ...compileRewardFixture(input), assets: [asset] };
        let output: RewardComposition;
        try {
          output = await options.processHost.execute({ scope, run, fixture, signal, request,
            timeoutMs: Math.min(run.timeoutMs, implementation.timeoutMs),
          });
        } catch (error) {
          // Infrastructure and cleanup failures must reach the worker as such.
          // An expected failed score must never satisfy an unsettled execution.
          if (!await options.processHost.cancel({ scope, run }).catch(() => false))
            throw new RewardFixtureCleanupPendingError(error);
          throw error;
        }
        const composition = RewardCompositionSchema.parse(output);
        const verified = composeBoundRewards({ binding: request.binding,
          taskHash: contentHash(request.task), outputHash: contentHash(request.evidence), results: composition.results });
        if (contentHash(composition) !== contentHash(verified)) throw new Error("reward_check_process_result_identity_mismatch");
        return verified.results[0]!;
      }
      return executeRewardFixture({
        reward: input.reward, fixture: input.fixture, signal: input.signal,
        modelJudge: input.reward.implementation.kind === "model_judge" ? await options.createModelJudge?.(input) : undefined,
        customVerifier: async ({ grader, task, evidence }) => {
          const asset = input.assets.find(asset => asset.id === grader.verifierRef.id);
          if (!asset) throw new Error("reward_check_source_missing");
          const source = verifyLearningTextAsset(asset, grader.verifierRef);
          const result = await options.executeJavaScript({
            source, exportName: grader.exportName, runtime: grader.runtime, signal: input.signal,
            timeoutMs: Math.min(grader.timeoutMs, input.run.timeoutMs),
            value: { task, attempt: evidence, input: task.input, output: evidence.output, expectedOutput: task.expectedOutput,
              evaluatorContext: input.fixture.evaluatorContext, infrastructureError: evidence.infrastructureError ?? null },
          });
          return { score: result.score, passed: result.passed, rewardEligible: grader.rewardEligible, failureClass: null,
            feedback: [result.feedback], visibleEvidenceRefs: [], privilegedEvidenceRefs: result.evidenceRefs };
        },
      });
    },
    async cancel(input) {
      const [processCleaned, judgeCleaned] = await Promise.all([
        options.processHost?.cancel(input) ?? true,
        options.createModelJudge ? options.cancelModelJudge?.(input) ?? false : true,
      ]);
      return processCleaned && judgeCleaned;
    },
  };
}
