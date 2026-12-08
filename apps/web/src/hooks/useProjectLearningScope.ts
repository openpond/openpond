import { createContext, useContext, useMemo } from "react";
import type { HostedTasksetSummary } from "openpond-sdk/taskset-catalog";
import { parseProjectSelection } from "../lib/app-models";
import { useProjectMemberships } from "./useProjectMemberships";

export type ProjectLearningLocation = "local" | "hosted";
export type ProjectLearningKind = "model" | "benchmark" | "dataset" | "grader";
export type ProjectLearningEvidence = {
  kind: ProjectLearningKind;
  location: ProjectLearningLocation;
  id: string;
  revision?: number;
  contentHash?: string;
};

export const ProjectLearningEvidenceContext = createContext<{
  projectKey: string | null;
  records: ProjectLearningEvidence[];
  chatBenchmarks: string[];
  hostedDatasets: readonly HostedTasksetSummary[];
  pending: boolean;
} | null>(null);

function resourceKey(kind: ProjectLearningKind, location: ProjectLearningLocation, id: string) {
  return JSON.stringify([kind, location, id]);
}

export function useProjectLearningScope() {
  const { projectKey, membershipsFor, scopedModelProjects, loading, hostedActivity } = useProjectMemberships();
  const memberships = membershipsFor(projectKey);
  const evidence = useContext(ProjectLearningEvidenceContext);
  return useMemo(() => {
    const direct = new Set<string>();
    const deviceModelNames = new Map<string, string>();
    const hostedModelNames = new Map<string, string>();
    const benchmarkNames = new Map<string, string>();
    for (const link of memberships) {
      const { kind, location, id } = link.resource;
      direct.add(resourceKey(kind, location, id));
      if (kind === "model" && location === "hosted" && link.resource.label) hostedModelNames.set(id, link.resource.label);
      if (kind === "model" && link.source === "device" && link.resource.label) deviceModelNames.set(id, link.resource.label);
      if (kind === "benchmark" && link.resource.label) benchmarkNames.set(resourceKey(kind, location, id), link.resource.label);
    }
    for (const model of scopedModelProjects) {
      if (!model.hostedProjectId) continue;
      const local = resourceKey("model", "local", model.id);
      const hosted = resourceKey("model", "hosted", model.hostedProjectId);
      if (direct.has(local) || direct.has(hosted)) {
        direct.add(local);
        direct.add(hosted);
      }
    }
    const related = new Map<string, ProjectLearningEvidence[]>();
    if (evidence?.projectKey === projectKey) {
      for (const record of evidence.records) {
        const key = resourceKey(record.kind, record.location, record.id);
        const records = related.get(key);
        if (records) records.push(record);
        else related.set(key, [record]);
      }
    }
    const project = parseProjectSelection(projectKey);
    const trainingRunIds = new Set(hostedActivity?.trainingRunIds);
    const deviceTraining = hostedActivity?.deviceTraining;
    const deviceJobs = new Map(deviceTraining?.jobs.map(job => [job.id, job.modelProjectId]));
    return {
      projectKey,
      hasHostedDatasetLinks: memberships.some(link => link.resource.kind === "dataset" && link.resource.location === "hosted") ||
        Boolean(evidence?.projectKey === projectKey && evidence.records.some(row => row.kind === "dataset" && row.location === "hosted")),
      hostedDatasets: evidence?.projectKey === projectKey ? evidence.hostedDatasets : [],
      loading: Boolean(projectKey && loading),
      deviceTraining,
      deviceModelName(id?: string | null) {
        return id ? deviceModelNames.get(id) : undefined;
      },
      hostedModelName(id?: string | null) {
        return id ? hostedModelNames.get(id) : undefined;
      },
      benchmarkName(location: ProjectLearningLocation, id: string) {
        return benchmarkNames.get(resourceKey("benchmark", location, id));
      },
      evidencePending: Boolean(projectKey && evidence?.projectKey === projectKey && evidence?.pending),
      allowsTrainingRun(id?: string | null) {
        return !projectKey || Boolean(id && (trainingRunIds.has(id) || deviceJobs.has(id)));
      },
      deviceTrainingRunProject(id: string, modelProjectId?: string) {
        const model = deviceJobs.get(id);
        return model && (!modelProjectId || model === modelProjectId) ? deviceTraining?.projectId : undefined;
      },
      allowsChatBenchmark(sessionId: string, scopeId: string) {
        return !projectKey || Boolean(evidence?.projectKey === projectKey &&
          evidence.chatBenchmarks.includes(JSON.stringify([sessionId, scopeId])));
      },
      ownsProject(location: ProjectLearningLocation, id?: string | null) {
        return Boolean(id && project?.id === id && (project.kind === "cloud" ? "hosted" : "local") === location);
      },
      directlyAllows(kind: ProjectLearningKind, location: ProjectLearningLocation, id?: string | null) {
        return !projectKey || Boolean(id && direct.has(resourceKey(kind, location, id)));
      },
      allows(kind: ProjectLearningKind, location: ProjectLearningLocation, id?: string | null,
        revision?: number | null, contentHash?: string | null) {
        if (!projectKey) return true;
        if (!id) return false;
        const key = resourceKey(kind, location, id);
        return direct.has(key) || Boolean(related.get(key)?.some(record =>
          (!revision || revision === record.revision) && (!contentHash || contentHash === record.contentHash)));
      },
    };
  }, [projectKey, memberships, scopedModelProjects, loading, hostedActivity, evidence]);
}

export type ProjectLearningScope = ReturnType<typeof useProjectLearningScope>;
