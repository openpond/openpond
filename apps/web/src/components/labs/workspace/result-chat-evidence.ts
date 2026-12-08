import type { LocalExperimentRecord } from "@openpond/contracts";
import type { ExperimentCaseIdentity, ExperimentCaseResult, ExperimentManifest } from "@openpond/evals/experiments";
import type { ExperimentGraderPin, ExperimentRunDetails } from "openpond-sdk/experiments";
import type {
  StoredTrainingResultReference,
  TrainingEvaluationTaskPage,
  TrainingEvaluationTaskResult,
} from "openpond-sdk/training";

type Dataset = ExperimentRunDetails["request"]["taskset"];
type Ref = { id: string; contentHash: string };
type HostedRun = { id: string; manifestHash: string };
type LocalRun = { id: string; executionHash: string };
type GraderPin = Pick<ExperimentGraderPin, "id" | "version" | "contentHash" | "release">;

export type ResultChatReference =
  | {
      kind: "hosted_benchmark_task";
      execution: HostedRun;
      passId: string | null;
      dataset: Dataset;
      task: ExperimentCaseIdentity;
      receiptId: string;
      resultHash: string;
      resultManifest: Ref;
      graders: readonly ExperimentCaseResult["feedback"][number]["evaluator"][];
      model: ExperimentManifest["target"];
    }
  | {
      kind: "admitted_benchmark_task";
      execution: HostedRun;
      dataset: Dataset;
      task: ExperimentCaseIdentity;
      receiptId: string;
      evidenceHash: string;
    }
  | {
      kind: "local_benchmark_task";
      execution: LocalRun;
      scoringPass: LocalRun | null;
      dataset?: Dataset;
      taskId: string;
      receiptId: string;
      seed: string;
      resultHash: string;
      model: Pick<LocalExperimentRecord["model"], "providerId" | "modelId" | "configurationHash">;
      graders: readonly GraderPin[];
    }
  | {
      kind: "retained_evaluation_task";
      jobId: string;
      evaluation: TrainingEvaluationTaskPage["evaluation"];
      role: TrainingEvaluationTaskPage["kind"];
      policyVersion: TrainingEvaluationTaskPage["policyVersion"];
      dataset: TrainingEvaluationTaskPage["taskset"];
      pageHash: string;
      taskId: string;
      taskHash: string;
      resultHash: string;
      outputHash: string;
      evidence: TrainingEvaluationTaskResult["evidence"];
    }
  | StoredTrainingResultReference;

export type ResultChatVerdict = {
  key: string;
  label: string;
  status: string;
  value: unknown;
  passed?: boolean | null;
  revision: string | number;
  fingerprint: string;
};

export type ResultChatEvidence = {
  input?: unknown;
  output?: unknown;
  verdicts?: readonly ResultChatVerdict[];
};

export const resultChatSections = [
  { id: "input", label: "Frozen policy input", option: "Include retained input" },
  { id: "output", label: "Actual retained output", option: "Include actual output" },
  { id: "verdicts", label: "Retained grader verdicts", option: "Include grader verdicts" },
] as const;

export function resultChatEvidenceText(value: unknown): string | null {
  if (value == null) return null;
  return typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? null;
}
