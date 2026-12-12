import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { ProviderSettingsSchema, type LocalDatasetRecord } from "@openpond/contracts";
import { SqliteStore } from "../store/store.js";
import { createLocalDatasetService } from "../training/local-dataset-service.js";
import { createChatExperiments } from "./chat-experiments.js";
import { CLAUDE_REQUIRED_FLAGS } from "./claude-process-readiness.js";

// A local run must preserve provider-bound schema and isolation through admission,
// the actual subprocess argv, and the same retained results used by the catalog.
test.skipIf(process.platform === "win32")("saved Claude benchmark dispatches lightweight print mode and retains structured results", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "openpond-claude-benchmark-"));
  const store = new SqliteStore(home);
  const ownerId = "claude-benchmark-owner";
  const modelId = "claude-fixture-exact";
  const expectedOutput = { category: "invoice" };
  const datasetSchema = { type: "object", properties: { category: { type: "string" } }, required: ["category"], additionalProperties: false };
  const jsonSchema = { ...datasetSchema, properties: { category: { type: "string", enum: ["invoice"] } } };
  await writeFile(path.join(home, "claude"), `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("2.1.217"); process.exit(0); }
if (args.includes("--help")) { console.log(${JSON.stringify(CLAUDE_REQUIRED_FLAGS.join(" "))}); process.exit(0); }
const argument = name => args[args.indexOf(name) + 1];
const reply = event => console.log(JSON.stringify({ ...event, session_id: argument("--session-id") }));
reply({ type: "system", subtype: "init", model: argument("--model"), tools: ["StructuredOutput"], mcp_servers: [] });
const input = require("node:readline").createInterface({ input: process.stdin });
input.once("line", line => {
  reply({ type: "fixture.argv", args, prompt: JSON.parse(line).message.content });
  reply({ type: "result", result: "", structured_output: ${JSON.stringify(expectedOutput)},
    total_cost_usd: 0.001, usage: { input_tokens: 12, output_tokens: 6 } });
});`, { mode: 0o700 });
  vi.stubEnv("PATH", [home, process.env.PATH].join(path.delimiter));
  const datasets = createLocalDatasetService({ store, home });
  await store.claimLocalExperimentOwner(ownerId);
  const experiments = await createChatExperiments({ store, home, ownerId, datasets, state: async () => ({
    settings: ProviderSettingsSchema.parse({
      providers: { anthropic: { id: "anthropic", enabled: true } },
      modelCaches: { anthropic: { providerId: "anthropic", source: "manual", models: [
        { id: modelId, providerId: "anthropic", displayName: "Fixture", source: "manual", contextWindow: 4096, outputLimit: 128 },
      ] } },
    }),
    secrets: { version: 1, providers: { anthropic: { source: "local_secret", value: "fixture-key",
      envVar: null, oauth: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
      lastValidatedAt: null, lastError: null } } },
  }) });
  try {
    const { record } = await datasets.request({ action: "create", operationId: "create-claude-panel", payload: {
      name: "Receipt classification",
      draft: {
        objective: "Classify receipts",
        output: { mode: "structured_json", jsonSchema: datasetSchema, renderer: null },
        tasks: [{ schemaVersion: "openpond.taskData.v1", id: "receipt", clusterKey: "receipt", split: "test",
          input: { prompt: "Classify invoice A." }, expectedOutput: { text: JSON.stringify(expectedOutput), private: "GOLD_CANARY" },
          policyVisibleContext: {}, privilegedContextRef: null, sourceRefs: [], tags: [], metadata: {} }],
        graders: [{ id: "exact", version: "1", label: "Exact answer", kind: "content", weight: 1,
          hardGate: true, rewardEligible: false, privileged: true, config: { operator: "final_answer_equals_expected" }, metadata: {} }],
      },
    } }) as { record: LocalDatasetRecord };
    const command = {
      datasetId: record.workspace.draft.id, revision: 1, operationId: "local-claude-structured",
      taskLimit: 112, maximumCostUsd: 0.1, models: [{ providerId: "claude-code", modelId }], jsonSchema,
    };
    const submitted = await experiments.run(command);
    expect(submitted.errors).toEqual([]);
    const [run] = submitted.runs;
    expect(run?.configuration.request.datasetSplit).toBe("test");
    expect(run?.configuration.request.policy).toMatchObject({
      localRuntime: { providerId: "claude-code", toolMode: "none", outputSchema: jsonSchema },
    });
    await experiments.service.wait(run!.id);
    const result = await experiments.service.result({ teamId: experiments.scope, id: run!.id });
    const completed = await experiments.service.read({ teamId: experiments.scope, id: run!.id });
    expect(completed.startedAt).toBeDefined();
    expect(Date.parse(completed.startedAt!)).toBeGreaterThanOrEqual(Date.parse(completed.createdAt));
    expect(Date.parse(completed.startedAt!)).toBeLessThanOrEqual(Date.parse(completed.completedAt!));
    expect(result.cases).toMatchObject([{ status: "completed", output: JSON.stringify(expectedOutput), grade: { score: 1 } }]);
    const trace = await store.localExperimentTrace({ teamId: experiments.scope, id: run!.id, caseId: result.cases[0]!.receiptId, limit: 500 });
    const observed = trace.items.find(({ type, payload }) =>
      type === "external.stream" && (payload as { event?: { type: string } }).event?.type === "fixture.argv");
    expect(observed).toBeDefined();
    const { args, prompt } = (observed!.payload as { event: { args: string[]; prompt: string } }).event;
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args).toEqual(expect.arrayContaining(["-p", "--tools", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", "--json-schema"]));
    expect(value("--tools")).toBe("");
    expect(value("--system-prompt").length).toBeLessThan(1_000);
    expect(JSON.parse(value("--mcp-config"))).toEqual({ mcpServers: {} });
    expect(JSON.parse(value("--json-schema"))).toEqual(jsonSchema);
    expect(prompt).toContain("Classify invoice A.");
    expect(prompt).not.toContain("GOLD_CANARY");
    expect((await experiments.service.list({ teamId: experiments.scope })).items).toContainEqual(expect.objectContaining({ id: run!.id, status: "completed" }));
    expect((await experiments.run(command)).runs.map(item => item.id)).toEqual([run!.id]);
    await expect(experiments.run({ ...command, toolMode: "default" })).rejects.toThrow(/different inputs/);
  } finally {
    await experiments.service.close();
    await store.releaseLocalExperimentOwner(ownerId);
    await store.close();
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
