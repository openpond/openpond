import type { PublicHostedModelProjectSummary } from "@openpond/contracts";

export type HostedModelProjectLocalState =
  | "not_pulled"
  | "up_to_date"
  | "remote_ahead"
  | "local_ahead"
  | "diverged"
  | "local_conflict";

export type HostedModelProjectCatalog = {
  teamId: string;
  projects: Array<{
    project: Omit<PublicHostedModelProjectSummary, "trainingSetup"> & {
      trainingSetup: Pick<PublicHostedModelProjectSummary["trainingSetup"], "baseModel" | "method" | "tasksetRef" | "evaluationTasksetRef"> & {
        recipe: Pick<NonNullable<PublicHostedModelProjectSummary["trainingSetup"]["recipe"]>, "parameterization"> | null;
      };
    };
    localProjectId: string | null;
    localRevision: number | null;
    localState: HostedModelProjectLocalState;
  }>;
  generatedAt: string;
  cached: boolean;
  refreshing?: boolean;
  refreshFailed?: boolean;
  snapshotId?: string;
};
