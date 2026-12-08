import { createHash } from "node:crypto";
import { RetainedProjectEvaluationSchema, type RetainedProjectEvaluation } from "@openpond/contracts";
import {
  parseAndVerifyTrainingEvaluationTaskPage, TrainingEvaluationTaskPageSchema, type TrainingEvaluationTaskPage,
} from "openpond-sdk/training";
import { attachedFolders, readTrainingProject } from "./hosted-training-projects.js";
import type { ProjectMembershipAccess } from "./project-membership-authority.js";
import { createProjectMembershipStore, ProjectMembershipError } from "./project-membership-store.js";
import {
  readRetainedEvaluationFile, readRetainedEvaluationIndex, RetainedEvaluationArchiveSchema,
  retainedEvaluationArchiveKey, writeRetainedEvaluationIndex,
} from "./retained-project-evaluations.js";

export type RetainedEvaluationSource = Pick<RetainedProjectEvaluation, "name" | "origin" | "model"> & {
  path: string;
  scoring?: { fingerprint: string; direction: "higher" | "lower" };
};

type IndexedPage = {
  source: RetainedEvaluationSource;
  retainedAt: string;
  value: Omit<TrainingEvaluationTaskPage, "tasks"> & {
    tasks: Pick<TrainingEvaluationTaskPage["tasks"][number], "taskId" | "taskSha256" | "score">[];
  };
};

type RetainedEvaluationInput = {
  home: string;
  access: ProjectMembershipAccess;
  projectKey: string;
  localProjectKey: string;
  folderPath: string;
  sources: readonly RetainedEvaluationSource[];
};

export async function prepareRetainedProjectEvaluations(input: RetainedEvaluationInput) {
  const { home, access, projectKey, localProjectKey, folderPath, sources } = input;
  const project = await readTrainingProject(access, projectKey);
  if (project.archived) throw new ProjectMembershipError(404, "The hosted project is unavailable.");
  const store = createProjectMembershipStore(home);
  const local = store.localProject(localProjectKey);
  if (!local || !(local.sourceFolders ?? [local.workspacePath]).includes(folderPath)) {
    throw new ProjectMembershipError(404, "Choose a registered source folder in this project.");
  }
  async function assertAttached() {
    const current = store.localProject(localProjectKey);
    if (!current || current.createdAt !== local?.createdAt || !(current.sourceFolders ?? [current.workspacePath]).includes(folderPath)) {
      throw new ProjectMembershipError(409, "The registered source folder changed during indexing.");
    }
    const { folders } = await attachedFolders(access, home, store, new Map([[localProjectKey, current]]), new Map([[projectKey, project]]));
    if (!folders.some(folder => folder.projectKey === projectKey)) {
      throw new ProjectMembershipError(409, "Attach the source folder to this project before indexing its evaluation history.");
    }
    await access.assertCurrent();
  }
  await assertAttached();
  const references: Record<string, string> = {};
  const snapshots = new Map<string, IndexedPage[][]>();
  const modelIds = new Set(project.content.resources.filter(link => link.kind === "training_configuration").map(link => link.resourceId));
  for (const source of sources) {
    access.signal.throwIfAborted();
    if (source.model && !modelIds.has(source.model.projectId)) {
      throw new ProjectMembershipError(409, "The model associated with this evidence is unavailable in the project.");
    }
    const { value, retainedAt } = await readRetainedEvaluationFile(folderPath, source.path).then(async archived => {
      const page = TrainingEvaluationTaskPageSchema.parse(archived.value);
      return { value: await parseAndVerifyTrainingEvaluationTaskPage(page, page), retainedAt: archived.retainedAt };
    }).catch(() => {
      throw new ProjectMembershipError(422, `Cannot verify the retained evaluation page at ${source.path}.`);
    });
    // A file can preserve its original workspace after being attached locally
    // to another project. It grants no access to that workspace or its runs.
    if (Object.hasOwn(references, value.contentHash)) continue;
    references[value.contentHash] = source.path;
    const key = JSON.stringify([value.teamId, value.jobId, value.evaluation, value.kind, value.policyVersion, value.taskset,
      value.panelSha256, value.total, source.model ?? null, source.scoring ?? null]);
    const alternatives = snapshots.get(key) ?? [];
    const end = value.offset + value.tasks.length;
    const group = alternatives.find(items => items.every(item => item.value.offset >= end ||
      item.value.offset + item.value.tasks.length <= value.offset)) ?? [];
    if (!group.length) alternatives.push(group);
    group.push({ source, retainedAt, value: { ...value, tasks: value.tasks.map(({ taskId, taskSha256, score }) => ({
      taskId, taskSha256, score,
    })) } });
    snapshots.set(key, alternatives);
  }
  const runs = [...snapshots.values()].flatMap(alternatives => alternatives.map(summarizeRetainedEvaluation))
    .sort((a, b) => b.retainedAt.localeCompare(a.retainedAt) || a.id.localeCompare(b.id));
  const archive = RetainedEvaluationArchiveSchema.parse({
    projectCreatedAt: project.createdAt, localProjectKey, localProjectCreatedAt: local.createdAt, folderPath, references, runs,
  });
  const reviewHash = createHash("sha256").update(JSON.stringify([access.ownerKey, projectKey, archive])).digest("hex");
  return {
    review: { reviewHash, runs, pageCount: Object.keys(references).length },
    async save(expectedReviewHash = reviewHash) {
      if (expectedReviewHash !== reviewHash) {
        throw new ProjectMembershipError(409, "The selected pages changed. Review them again before attaching.");
      }
      const current = await readTrainingProject(access, projectKey, project.createdAt);
      if (current.archived) throw new ProjectMembershipError(404, "The hosted project is unavailable.");
      await assertAttached();
      const key = retainedEvaluationArchiveKey(access.ownerKey, projectKey);
      const { archives, revision } = readRetainedEvaluationIndex(home, key);
      const seen = new Set(archives.filter(item => item.projectCreatedAt === project.createdAt &&
        item.localProjectKey === localProjectKey && item.localProjectCreatedAt === local.createdAt && item.folderPath === folderPath)
        .flatMap(item => item.runs.map(run => run.id)));
      const added = runs.filter(run => !seen.has(run.id));
      if (added.length) {
        const hashes = new Set(added.flatMap(run => run.pages.map(page => page.hash)));
        const addedReferences = Object.fromEntries(Object.entries(references).filter(([hash]) => hashes.has(hash)));
        writeRetainedEvaluationIndex(home, key, [...archives, { ...archive, references: addedReferences, runs: added }], revision);
      }
      return { runs: added.length, pages: Object.keys(references).length, scored: runs.reduce((sum, run) => sum + run.scored, 0) };
    },
  };
}

/** Register reviewed references without copying or uploading evidence. */
export async function indexRetainedProjectEvaluations(input: RetainedEvaluationInput) {
  return (await prepareRetainedProjectEvaluations(input)).save();
}

function summarizeRetainedEvaluation(group: IndexedPage[]) {
  group.sort((a, b) => a.value.offset - b.value.offset);
  const { source, value } = group[0]!;
  const pages = group.map(item => ({ offset: item.value.offset, hash: item.value.contentHash }));
  const tasks = group.flatMap(item => item.value.tasks);
  if (new Set(tasks.map(task => task.taskId)).size !== tasks.length) {
    throw new ProjectMembershipError(409, "The retained evaluation contains overlapping task records.");
  }
  const digest = (identity: unknown) => createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  const comparisonPanel = digest([value.teamId, value.taskset.id, value.taskset.revision, value.taskset.contentHash, value.panelSha256]);
  const scoreCohort = source.scoring && tasks.length === value.total ? {
    id: digest([comparisonPanel, source.scoring.fingerprint, source.scoring.direction,
      tasks.map(task => [task.taskId, task.taskSha256]).sort(([left], [right]) => left!.localeCompare(right!))]),
    direction: source.scoring.direction,
  } : undefined;
  return RetainedProjectEvaluationSchema.parse({
    id: digest(pages),
    name: source.name, jobId: value.jobId, origin: source.origin, evaluationId: value.evaluation.id,
    evaluationHash: value.evaluation.contentHash, kind: value.kind, policyVersion: value.policyVersion,
    tasksetId: value.taskset.id, tasksetRevision: value.taskset.revision, tasksetHash: value.taskset.contentHash,
    panelHash: value.panelSha256, comparisonPanel, scoreCohort, retainedAt: group.map(item => item.retainedAt).sort().at(-1),
    model: source.model, scored: tasks.length, total: value.total,
    meanScore: tasks.reduce((sum, task) => sum + task.score, 0) / tasks.length, pages,
  });
}
