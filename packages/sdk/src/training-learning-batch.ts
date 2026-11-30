import { TasksetSchema, type GeneratedTaskFile } from "./taskset-authored-contracts.js";
import type { GraderFixture, LearningSignalInventory, TasksetSourceRef } from "./taskset-draft-core.js";
import { LearningBatchDatasetSourceRefSchema } from "./taskset-draft-dataset-sources.js";
import { scanAndRedactEvidence } from "./training-privacy.js";
import { compileTaskBatch, learningRef, taskBatchPackageMetadata, verifyLearningTextAsset, type LearningTextAsset, type RewardBinding, type RewardComposition, type RewardRelease, type TaskAdmissionDecision, type TaskBatch, type TaskDefinition, type TaskEvidence } from "@openpond/evals";
import { computeTasksetHash } from "./taskset-authored-validation.js";
import { contentHash } from "@openpond/harness";
import { projectLearningBatchGraders } from "./taskset-package-grader-projection.js";
import { materializeLearningBatchAssets } from "./learning-batch-assets.js";
import { MAX_TASKSET_PACKAGE_BYTES } from "./taskset-package-files.js";

/** Projects a sealed batch into training inputs. The public batch compiler
 * rechecks every evidence/decision snapshot before adaptation. */
export function materializeLearningBatchTaskset(input: {
  batch: TaskBatch; definition: TaskDefinition; binding: RewardBinding; rewards: RewardRelease[];
  evidence: TaskEvidence[]; decisions: TaskAdmissionDecision[]; profileId: string;
  source: TasksetSourceRef;
  assets?: LearningTextAsset[];
  assetBytes?: ReadonlyMap<string, Uint8Array>;
}) {
  const release = compileTaskBatch(input);
  const metadata = taskBatchPackageMetadata(release);
  const work = release.environment.kind === "work";
  const profileTask = release.environment.kind === "agent"
    && release.environment.entrypoint === "openpond.profile-task.v1"
    && input.batch.purpose === "reward_training";
  const text = release.environment.kind === "text" && !release.tools.length;
  if ((!work && ((!text && !profileTask) || release.tasks.some(task => task.artifactRefs.length)))
    || (work && release.tasks.some(task => !task.requiredOutputs?.length))) {
    throw new Error("This learning batch requires a supported text, Work or reward-training Profile environment.");
  }
  const environmentKind = work ? "work" : profileTask ? "agent" : "chat";
  // A Profile environment owns its terminal state and grade. Its task schema
  // describes verifier input and does not impose a JSON grammar on the policy.
  const outputContract = work
    ? { mode: "artifacts", requiredOutputSource: "task.requiredOutputs" }
    : { mode: "structured_json", jsonSchema: input.definition.outputSchema, renderer: null };
  const sourceId = input.source.id;
  const materialized = materializeLearningBatchAssets({ tasks: release.tasks, sourceId, assets: input.assets, assetBytes: input.assetBytes });
  const portableTasks = new Map(release.tasks.map(task => [task.id, task]));
  const signals: LearningSignalInventory = { demonstrations: [], preferences: [], corrections: [], feedback: [], rewards: [], labels: [] };
  const fixtures: GraderFixture[] = [];
  for (const admission of metadata.admissions) {
    const evidence = input.evidence.find((item) => item.id === admission.evidence.id)!;
    const decision = input.decisions.find((item) => item.id === admission.decision.id)!;
    if (input.batch.purpose === "reward_training" && decision.grade?.training.status === "scored") signals.rewards.push({
      id: `reward-${admission.taskId}`, taskId: admission.taskId, kind: "reward", task: input.definition.instructions,
      rules: [{ id: input.binding.id, points: 1, condition: "Execute the released Reward binding with its declared normalization, weights and gates." }],
      otherwisePoints: 0, executable: true, approved: true, confidence: 1, sourceRefs: [sourceId], artifactRef: input.binding.id,
      metadata: { rewardBinding: learningRef(input.binding), evidence: admission.evidence, decision: admission.decision },
    });
    if (admission.supervisedTarget !== null) signals.demonstrations.push({ kind: "demonstration", id: `demo-${admission.taskId}`, taskId: admission.taskId, sourceRefs: [sourceId], artifactRef: admission.decision.id, approved: true, confidence: 1, prompt: null, response: JSON.stringify(admission.supervisedTarget), metadata: { evidence: admission.evidence, decision: admission.decision, targetGradeHash: decision.targetGrade?.contentHash } });
    for (const [kind, output, grade] of [["observed", evidence.submission.observedOutput, decision.grade], ["target", decision.approvedTarget, decision.targetGrade]] as const) {
      const outcome = fixtureOutcome(grade);
      if (output === null || outcome === null) continue;
      fixtures.push({ id: `fixture-${kind}-${admission.taskId}`, taskId: admission.taskId, label: outcome.passed ? "positive" : "negative", output, infrastructureError: null, expectedPassed: outcome.passed, expectedRewardEligible: outcome.rewardEligible, metadata: { gradeReceiptHash: grade!.contentHash, evidence: admission.evidence, decision: admission.decision } });
    }
  }
  // Online reward training grades fresh rollouts. A task-only reviewed batch
  // has no prior response receipt, so do not invent a calibration fixture.
  if (!fixtures.length && input.batch.purpose !== "reward_training") throw new Error("Grade at least one reviewed response before preparing this batch. Grader fixtures must come from actual receipts.");
  const graders = projectLearningBatchGraders(input.binding, input.rewards, input.assets);
  const generatedFiles: GeneratedTaskFile[] = [];
  for (const grader of release.graders) {
    if (grader.kind !== "custom_verifier") continue;
    const asset = input.assets?.find((asset) => asset.id === grader.verifierRef.id);
    if (!asset) throw new Error(`Reward ${grader.id} is missing its immutable verifier source.`);
    const module = grader.verifierRef.path;
    if (!generatedFiles.some((file) => file.path === module)) generatedFiles.push({ path: module, role: "verifier", content: verifyLearningTextAsset(asset, grader.verifierRef) });
  }
  const taskset = TasksetSchema.parse({
    schemaVersion: "openpond.taskset.v1", id: `learning-${contentHash([input.profileId, input.batch.contentHash]).slice(0, 40)}`, revision: 1,
    profileId: input.profileId, profileRelease: null, createImproveRunId: null, name: `${input.definition.name} · ${input.batch.examples.length} approved examples`, objective: input.definition.instructions,
    purpose: "general", benchmark: null, status: "needs_review", sourceRefs: [input.source], datasetArtifact: null,
    policy: release.policy,
    environment: { protocolVersion: "openpond.taskEnvironment.v1", kind: environmentKind, entrypoint: release.environment.entrypoint, stateful: release.environment.stateful, deterministicSeeds: release.environment.deterministicSeeds, toolNames: release.tools.map(tool => tool.name), lifecycle: ["create", "reset", "step", "grade", "cleanup"], defaultTimeoutMs: release.environment.defaultTimeoutMs, networkPolicy: release.environment.networkPolicy, metadata: { portableEnvironment: release.environment, portableTools: release.tools } },
    capabilities: { schemaVersion: "openpond.tasksetCapabilities.v1", taskKind: environmentKind === "chat" ? "chat" : "single_agent", supportedSignals: signals.demonstrations.length ? ["demonstration", "reward"] : ["reward"], compatibleMethods: input.batch.purpose === "supervised_training" ? ["sft"] : input.batch.purpose === "reward_training" ? ["grpo", "ppo"] : ["none"], rewardKinds: [...new Set(release.graders.map(grader => grader.kind === "human" ? "human" : grader.kind === "model_judge" ? "model_judge" : "deterministic"))], requiresTools: release.tools.length > 0, requiresState: release.environment.stateful, requiresPrivilegedGrading: true, environmentPlacements: ["local", "remote"], exportable: true, portabilityBlockers: [] },
    tasks: materialized.tasks.map(task => ({ ...task, schemaVersion: "openpond.taskData.v1", sourceRefs: [sourceId], metadata: { portableTaskRecord: portableTasks.get(task.id)!, admission: metadata.admissions.find((entry) => entry.taskId === task.id), exampleOrigin: input.evidence.find((evidence) => evidence.id === task.id)?.correctionFeedbackId ? "corrected" : "extracted" } })),
    graders, graderFixtures: fixtures, learningSignals: signals,
    authoringProvenance: { schemaVersion: "openpond.taskAuthoringProvenance.v1", model: null, modelConfig: {}, skillHash: contentHash("openpond-learning-batch-v1"), promptTemplateVersion: "learning-batch-v1", buildIntent: input.batch.purpose === "supervised_training" ? "demonstrations" : "verifiable_reward", buildSpecification: null, evidenceHashes: input.batch.examples.map((entry) => entry.evidence.contentHash), tasksetSdkVersion: "learning-batch-v1", sourceCommit: null, repairHistory: [], createdAt: input.batch.sealedAt },
    readiness: null, contentHash: "00000000", createdAt: input.batch.sealedAt, updatedAt: input.batch.sealedAt,
    metadata: { learning: metadata, learningRelease: learningRef(release), trainingMethod: input.batch.purpose === "supervised_training" ? "sft" : input.batch.purpose === "reward_training" ? "grpo" : "none", ...(profileTask ? {} : { tasksetOutputContract: outputContract }) },
  });
  return { taskset: TasksetSchema.parse({ ...taskset, contentHash: computeTasksetHash(taskset) }), release, generatedFiles, tasksetAssetBytes: materialized.tasksetAssetBytes };
}

function fixtureOutcome(grade: RewardComposition | null) {
  if (!grade) return null;
  const outcome = grade.training.status === "not_configured" ? grade.evaluation : grade.training;
  if (outcome.status !== "scored") return null;
  return { passed: outcome.passed === true, rewardEligible: grade.training.status === "scored" };
}

/** Shared admission-to-training preparation. No caller may claim a passed
 * privacy scan without executing the same checks over the pinned evidence.
 */
export function prepareReviewedLearningBatch(input: Omit<Parameters<typeof materializeLearningBatchTaskset>[0], "source"> & {
  admissionContext?: "explicit_local_batch_review" | "explicit_hosted_batch_review";
}) {
  const inputAssetText: string[] = [];
  let inputAssetSize = 0;
  for (const ref of new Map(input.evidence.flatMap(item => item.submission.assets.map(ref => [ref.id, ref] as const))).values()) {
    const bytes = input.assetBytes?.get(ref.id);
    const stored = input.assets?.find(asset => asset.id === ref.id);
    const size = bytes?.byteLength ?? (stored ? new TextEncoder().encode(stored.text).byteLength : 0);
    inputAssetSize += size;
    if (inputAssetSize > MAX_TASKSET_PACKAGE_BYTES) throw new Error("Learning input assets exceed the training package limit.");
    if (bytes) inputAssetText.push(new TextDecoder().decode(bytes));
    else if (stored) inputAssetText.push(stored.text);
  }
  const scan = scanAndRedactEvidence(JSON.stringify({
    tasks: input.evidence.map(item => item.submission), targets: input.decisions.map(item => item.approvedTarget), definition: input.definition,
    inputAssets: inputAssetText,
  }));
  if (scan.secretStatus !== "passed" || scan.piiStatus !== "passed") throw new Error(`Learning batch contains unresolved data findings (${scan.findings.join(", ")}). Correct the source examples and seal a revised batch before training.`);
  const source = LearningBatchDatasetSourceRefSchema.parse({
    schemaVersion: "openpond.learningBatchDatasetSource.v1", kind: "learning_batch",
    id: `batch-source-${input.batch.contentHash.slice(0, 40)}`, profileId: input.profileId,
    title: input.definition.name, sourceHash: input.batch.contentHash, occurredAt: input.batch.sealedAt,
    batch: learningRef(input.batch), taskDefinition: input.batch.taskDefinition, admittedBy: input.batch.sealedBy,
    licensingStatus: "approved", secretScanStatus: scan.secretStatus, piiScanStatus: scan.piiStatus,
    metadata: { admission: input.admissionContext ?? "explicit_local_batch_review", privacyScanner: "openpond-evidence-v1", findings: scan.findings },
  });
  return materializeLearningBatchTaskset({ ...input, source });
}
