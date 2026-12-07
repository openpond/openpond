import { createContext, useContext, useEffect, useMemo } from "react";
import type { ExperimentGraderPin } from "openpond-sdk/experiments";
import { modelsLocation, type ModelsRoute } from "../models-route";

export type WorkspaceDatasetIdentity = {
  id: string;
  revision: number;
  contentHash: string;
  location: "local" | "hosted";
};
export type RelatedWorkspaceView = { label: string; route: ModelsRoute; dataset?: WorkspaceDatasetIdentity };
export type VerifiedBenchmarkInputs = {
  label: string;
  route: ModelsRoute;
  links: RelatedWorkspaceView[];
};
export type WorkspaceInspection = {
  source: string;
  label: string;
  route: ModelsRoute;
  links: RelatedWorkspaceView[];
  benchmark?: VerifiedBenchmarkInputs;
};
export const ReportWorkspaceInspection = createContext<((inspection: WorkspaceInspection) => void) | null>(null);

export function useReportExperimentInspection({
  route, owner, label, dataset, graders, benchmarkGraders, active,
}: {
  route: ModelsRoute;
  owner: string;
  label?: string;
  dataset?: WorkspaceDatasetIdentity | null;
  graders: ExperimentGraderPin[];
  benchmarkGraders?: ExperimentGraderPin[];
  active: boolean;
}) {
  const report = useContext(ReportWorkspaceInspection);
  const identity = JSON.stringify([owner, route.resourceId, route.passId]);
  const relatedViews = (pins: ExperimentGraderPin[]): RelatedWorkspaceView[] => [
    ...(dataset ? [{
      label: `Dataset revision ${dataset.revision}`,
      dataset,
      route: modelsLocation("datasets", null, {
        area: route.area, detailTab: "tasks", resourceId: dataset.id,
        revision: dataset.revision, contentHash: dataset.contentHash,
        executionLocation: dataset.location,
        ...(dataset.location === "hosted" ? { datasetKind: "release" as const } : {}),
      }),
    }] : []),
    ...pins.flatMap(grader => grader.release ? [{
      label: `${grader.name || "Grader"} (r${grader.release.revision})`,
      dataset: dataset ?? undefined,
      route: modelsLocation("graders", null, {
        area: route.area, projectId: route.projectId, detailTab: "overview", executionLocation: "hosted",
        resourceId: grader.release.id, revision: grader.release.revision, contentHash: grader.release.contentHash,
      }),
    }] : []),
  ];
  const benchmark: VerifiedBenchmarkInputs | undefined = label && benchmarkGraders ? {
    label,
    // Focus returns to the verified definition even when chosen from a scored task.
    route: { ...route, collection: "default", detailTab: "configuration", passId: null, caseKey: null },
    links: relatedViews(benchmarkGraders),
  } : undefined;
  const serialized = active && label && route.resourceId
    ? JSON.stringify({ source: identity, label, route, links: relatedViews(graders), benchmark } satisfies WorkspaceInspection)
    : null;
  const inspection = useMemo(() => serialized ? JSON.parse(serialized) as WorkspaceInspection : null, [serialized]);
  useEffect(() => {
    if (inspection) report?.(inspection);
  }, [inspection, report]);
}
