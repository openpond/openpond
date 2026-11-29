import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { ProviderSettingsSchema, SessionSchema, type ChatContextSelection } from "@openpond/contracts";
import type { ManagedBenchmarkReview } from "@openpond/contracts/resource-setup";
import { contentHash } from "@openpond/harness";
import { canonicalSha256, ExperimentDraftSchema } from "openpond-sdk/training";
import { expect, test } from "vitest";
import { SqliteStore } from "../apps/server/src/store/store.js";
import { createChatExperimentScopes } from "../apps/server/src/training/chat-experiment-scope.js";
import { createChatResourceRuntime } from "../apps/server/src/training/chat-resource-runtime.js";

test("opening managed Benchmark review preserves saved cases and applies only deliberate Dataset edits", async () => {
  const at = "2026-10-01T00:00:00.000Z", teamId = "team", actorId = "actor", sessionId = "chat";
  const pin = { id: "source", contentHash: contentHash("source") };
  const release = { id: "dataset", revision: 1, contentHash: contentHash("dataset") };
  const model = { id: "model", portableProjectId: "portable", teamId, name: "Model", objective: null,
    defaultBaseModel: null, defaultDestinationId: null, trainingSetup: {}, sourceRevision: 1, sourceUpdatedAt: at,
    revision: 1, etag: pin.contentHash, createdAt: at, updatedAt: at };
  const base = { schemaVersion: "openpond.baseModelPreference.v1", modelId: "fixture/model", revision: "base-pin",
    tokenizerRevision: "tokenizer-pin", chatTemplateHash: pin.contentHash, modelAssetId: null, source: "managed" };
  const versionContent = { schemaVersion: "openpond.trainingModelVersion.v1", teamId, modelProjectId: model.id,
    portableProjectId: model.portableProjectId, jobId: "training-job", createdAt: at, executionReceipt: pin,
    request: { submissionHash: pin.contentHash, source: { modelProject: { ...pin, id: model.id, portableProjectId: model.portableProjectId,
      revision: 1 }, harnessRunManifest: pin, harnessRelease: pin, taskset: release, tasksetRelease: pin, dataset: pin,
      evidenceSets: [] }, baseModel: base, recipe: { method: "sft" } },
    candidate: { artifact: pin, checkpointId: "checkpoint", composition: "base", parent: null } };
  const version = { ...versionContent, contentHash: await canonicalSha256(versionContent) };
  const exact = { id: "exact", version: "1", contentHash: contentHash("exact"), mappings: [] };
  const alternate = { id: "alternate", version: "1", contentHash: contentHash("alternate"), mappings: [] };
  const tasks = [{ id: "frozen-a", split: "frozen_eval" }, { id: "frozen-b", split: "frozen_eval" },
    { id: "validation-a", split: "validation" }];
  const pages: number[] = [];
  const peer = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    response.setHeader("content-type", "application/json");
    if (request.method !== "GET" || request.headers["x-openpond-team-id"] !== teamId) {
      response.writeHead(403).end(JSON.stringify({ message: "Unexpected Benchmark request" }));
    } else if (url.pathname === "/v1/training/models/model/version") {
      response.end(JSON.stringify({ schemaVersion: "openpond.savedModelVersionRead.v1", teamId, model, version }));
    } else if (url.pathname.startsWith("/v1/taskset-catalog/releases/")) {
      response.end(JSON.stringify({ schemaVersion: "openpond.hostedTasksetSummary.v1", id: release.id, teamId, release,
        name: "Dataset", description: "", taskCount: tasks.length, buildIntent: "evaluate", methodHint: null,
        packageBytes: null, storedBytes: null, createdAt: at }));
    } else if (url.pathname === "/v1/dataset-workspaces/population") {
      const limit = Number(url.searchParams.get("limit"));
      pages.push(limit);
      const items = tasks.slice(0, limit);
      const content = { schemaVersion: "openpond.datasetPopulationPage.v1", teamId, release, view: "ids",
        taskCount: tasks.length, items, graders: [
          { ...exact, release: null, feedbackKey: "accuracy" }, { ...alternate, release: null, feedbackKey: "quality" },
        ], nextCursor: items.length < tasks.length ? items.at(-1)?.id : null };
      response.end(JSON.stringify({ ...content, contentHash: contentHash(content) }));
    } else {
      response.writeHead(404).end(JSON.stringify({ message: "Unexpected Benchmark path" }));
    }
  });
  const home = await mkdtemp(path.join(os.tmpdir(), "openpond-benchmark-dataset-"));
  const store = new SqliteStore(home);
  const unused = async (): Promise<never> => { throw new Error("Unexpected unrelated service"); };
  type Deps = Parameters<typeof createChatResourceRuntime>[0];
  let runtime: Awaited<ReturnType<typeof createChatResourceRuntime>> | undefined;
  try {
    peer.listen(0, "127.0.0.1");
    await once(peer, "listening");
    const address = peer.address();
    if (!address || typeof address === "string") throw new Error("Expected a loopback address");
    const apiOrigin = `http://127.0.0.1:${address.port}`;
    const owner = { actorId, apiOrigin };
    const versions = { candidate: { location: "cloud" as const, teamId, owner, modelProjectId: model.id,
      jobId: version.jobId, versionHash: version.contentHash } };
    const id = randomUUID(), name = "Reviewed Benchmark";
    const draft = ExperimentDraftSchema.parse({ schemaVersion: "openpond.experimentDraft.v1", id, name, operationType: "evaluate",
      startingModel: { source: "trained", label: model.name, inferenceModelId: null, baseModel: base, trainedVersion: version },
      evaluationForm: { executionLocation: "hosted", selection: { release, mode: "subset", ids: ["frozen-b"] }, source: null,
        form: { mode: "model", sourceId: "", profileChoiceId: "", name, release, modelId: "", targetId: "", seed: "17",
          budget: 0.01, outputTokens: 64, prompt: "", graderChoices: { [release.contentHash]: [exact] } } } });
    await store.claimLocalExperimentOwner("benchmark-owner");
    await store.insertSessionAtFront(SessionSchema.parse({ id: sessionId, provider: "codex", title: name, appId: null,
      appName: null, cwd: null, codexThreadId: null, pinned: false, archived: false, order: 0, status: "idle",
      createdAt: at, updatedAt: at, metadata: { resourceDraft: { kind: "benchmark", id, profileId: "default" } } }));
    const scopes = createChatExperimentScopes(store);
    const scope = (await scopes.createDraft(sessionId, draft)).scopes[0]!;
    if (draft.startingModel?.source !== "trained") throw new Error("Expected the exact saved Model");
    await scopes.setManagedBenchmarkVersions(sessionId, scope.id, {
      expectedRevision: 1, versions, model: draft.startingModel,
    });
    const target = { kind: "experiment", id: scope.id, scopeId: scope.id, sessionId, location: "local" };
    runtime = await createChatResourceRuntime({ store, home, ownerId: "benchmark-owner",
      access: async () => ({ teamId, actorId, apiBaseUrl: apiOrigin, token: "test-session" }), append: async () => {},
      state: async () => ({ settings: ProviderSettingsSchema.parse({}), secrets: { version: 1, providers: {} } }),
      imports: {} as Deps["imports"], visuals: {} as Deps["visuals"],
      teamExperiments: { request: unused, read: unused, result: unused }, resolveInvocation: unused });
    const dataset = { owner, teamId, release, label: "Dataset" };
    const reopen = async (expectedRevision: number, edits: Partial<ManagedBenchmarkReview> = {}) => (
      await runtime!.request("dataset", { action: "context_prepare_benchmark", payload: {
        sessionId, target, versions, expectedRevision, dataset, ...edits,
      } }) as { selection: ChatContextSelection }
    ).selection;

    const saved = await reopen(2);
    expect(saved.draftRevision).toBe(2);
    expect(saved.draft).toEqual(draft);
    expect(pages).toEqual([]);
    const graderEdit = { dataset: { ...dataset, graders: [alternate] }, datasetEdits: { graders: randomUUID() } };
    const graded = await reopen(2, graderEdit);
    expect(graded.draftRevision).toBe(3);
    expect(graded.draft?.evaluationForm?.selection?.ids).toEqual(["frozen-b"]);
    expect(graded.draft?.evaluationForm?.form.graderChoices[release.contentHash]).toEqual([alternate]);
    expect(pages).toEqual([1]);
    expect(await reopen(2, graderEdit)).toEqual(graded);
    expect(pages).toEqual([1]);
    const taskEdit = { split: "validation" as const, datasetEdits: { tasks: randomUUID() } };
    await expect(reopen(2, taskEdit)).rejects.toThrow("The Benchmark changed");
    const resampled = await reopen(3, taskEdit);
    expect(resampled.draftRevision).toBe(4);
    expect(resampled.draft?.evaluationForm?.selection?.ids).toEqual(["validation-a"]);
    expect(resampled.draft?.evaluationForm?.form.graderChoices[release.contentHash]).toEqual([alternate]);
    expect(await reopen(4)).toEqual(resampled);

    const cleared = await reopen(4, { dataset: null, datasetEdits: { release: randomUUID() } });
    expect(cleared.draft?.evaluationForm).toMatchObject({ selection: null, form: { release: null, graderChoices: {} } });
    expect(await reopen(cleared.draftRevision!)).toEqual(cleared);
  } finally {
    await runtime?.close();
    await store.close();
    peer.close();
    await rm(home, { recursive: true, force: true });
  }
});
