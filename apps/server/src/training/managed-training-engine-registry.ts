import type {ResolveTrainingActivityAuthority} from "./training-activity-authority.js";
import { TrainingExecutionRefSchema, type TrainingCatalog, type TrainingJob } from "@openpond/contracts";
import { TrainingAdapterRegistry, type TrainingDestinationRegistry } from "@openpond/training-sdk";
import type { SqliteStore } from "../store/store.js";
import { OpenPondManagedTrainingAdapter } from "./openpond-managed-training-adapter.js";

export function createDestinationTrainingEngineRegistry(input: {
  destinations: TrainingDestinationRegistry;
  store: SqliteStore;
  storeDir: string;
  resolveActivityAuthority?:ResolveTrainingActivityAuthority;
  resolveManagedAccess?: () => Promise<{ apiBaseUrl: string; token: string; teamId: string }>;
  resolveModelTrainingProject?: import("./model-project-hosting.js").ModelTrainingProjectResolver;
  catalog(): Promise<TrainingCatalog>;
}) {
  const adapters = new TrainingAdapterRegistry() as TrainingAdapterRegistry & {
    close(): Promise<void>;
    refreshManagedEvidence(job: TrainingJob): Promise<void>;
    managedEvaluationTasks(job: TrainingJob, evaluationId: string, options: { cursor?: string; limit?: number }): ReturnType<OpenPondManagedTrainingAdapter["evaluationTasks"]>;
    createCalibrationBatch(request: unknown): ReturnType<OpenPondManagedTrainingAdapter["createCalibrationBatch"]>;
    calibrationBatch(jobId: string): ReturnType<OpenPondManagedTrainingAdapter["calibrationBatch"]>;
    createRewardModelLaunch(request: Parameters<OpenPondManagedTrainingAdapter["createRewardModelLaunch"]>[0]): ReturnType<OpenPondManagedTrainingAdapter["createRewardModelLaunch"]>;
    rewardModelJob(jobId: string): ReturnType<OpenPondManagedTrainingAdapter["rewardModelJob"]>;
    cancelRewardModelJob(jobId: string, expectedVersion: number): ReturnType<OpenPondManagedTrainingAdapter["cancelRewardModelJob"]>;
  };
  const managed = new OpenPondManagedTrainingAdapter({
    store: input.store,
    storeDir: input.storeDir,
    resolveAccess: input.resolveManagedAccess,
    resolveModelTrainingProject: input.resolveModelTrainingProject,
  },input.resolveActivityAuthority);
  adapters.registerEngine(managed);
  adapters.close = () => managed.close();
  adapters.refreshManagedEvidence = async (job) => {
    const parsed = TrainingExecutionRefSchema.safeParse(job.metadata.portableExecutionRef);
    if (parsed.success && parsed.data.adapterId === "sandbox-managed-rl") {
      await managed.refreshEvidence(parsed.data);
    }
  };
  adapters.createCalibrationBatch = (request) => managed.createCalibrationBatch(request);
  adapters.managedEvaluationTasks = (job, evaluationId, options) => {
    const ref = TrainingExecutionRefSchema.parse(job.metadata.portableExecutionRef);
    if (ref.adapterId !== "sandbox-managed-rl" || ref.runId !== job.id) throw new Error("The Job does not belong to the managed training adapter.");
    return managed.evaluationTasks(ref, evaluationId, options);
  };
  adapters.calibrationBatch = (jobId) => managed.calibrationBatch(jobId);
  adapters.createRewardModelLaunch = (request) => managed.createRewardModelLaunch(request);
  adapters.rewardModelJob = (jobId) => managed.rewardModelJob(jobId);
  adapters.cancelRewardModelJob = (jobId, expectedVersion) => managed.cancelRewardModelJob(jobId, expectedVersion);
  return adapters;
}
