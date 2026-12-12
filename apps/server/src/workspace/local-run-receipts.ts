import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  LOCAL_EXPERIMENT_ARTIFACT_DIRECTORY, LOCAL_RUN_RECEIPT_DIRECTORY,
  LocalExperimentArtifactSchema, LocalRunReceiptSchema,
} from "@openpond/contracts/workspaces";

const MAX_RECORD_BYTES = 32 * 1024;

// Earlier training evaluation exports predate the versioned receipt. Project
// their paired measurements into the read model without rewriting the file
// or importing unverified paths, training charges or chat references.
const evaluation = z.object({
  evaluation_id: z.string().min(1),
  verifier_score: z.number(),
  valid: z.number().int().nonnegative(),
  invalid: z.number().int().nonnegative(),
  all_mae_usd: z.number().nonnegative(),
});
const pairedEvaluation = z.object({
  schemaVersion: z.never().optional(),
  run_id: z.string(), job_id: z.string().min(1).max(200), phase: z.string(),
  model: z.string(), finished_at: z.iso.datetime(),
  native_optimizer_steps: z.number().int().nonnegative(),
  target_tokens: z.number().int().nonnegative(),
  baseline: evaluation, candidate: evaluation,
}).transform(({ run_id, job_id, phase, model, finished_at, native_optimizer_steps, target_tokens, baseline, candidate }): z.input<typeof LocalRunReceiptSchema> => ({
  schemaVersion: "openpond.local-run.v1", id: run_id, name: phase, model, finishedAt: finished_at,
  method: "Checkpoint evaluation", split: phase, sampleCount: candidate.valid + candidate.invalid,
  metrics: [
    { label: "Candidate MAE", value: candidate.all_mae_usd, unit: "USD" },
    { label: "Baseline MAE", value: baseline.all_mae_usd, unit: "USD" },
    { label: "Candidate verifier score", value: candidate.verifier_score },
    { label: "Baseline verifier score", value: baseline.verifier_score },
    { label: "Optimizer steps", value: native_optimizer_steps },
    { label: "Training target tokens", value: target_tokens },
  ],
  notes: `Training job ${job_id}. Valid outputs ${candidate.valid} of ${candidate.valid + candidate.invalid}.`,
})).pipe(LocalRunReceiptSchema);
const localRun = z.union([LocalRunReceiptSchema, pairedEvaluation]);

export async function readLocalRunReceipts(root: string) {
  const result = await readLocalRecords(root, LOCAL_RUN_RECEIPT_DIRECTORY, localRun);
  result.items.sort((left, right) => right.finishedAt.localeCompare(left.finishedAt) || left.id.localeCompare(right.id));
  return result;
}

export function readLocalExperimentArtifacts(root: string) {
  return readLocalRecords(root, LOCAL_EXPERIMENT_ARTIFACT_DIRECTORY, LocalExperimentArtifactSchema);
}

async function readLocalRecords<T extends { id: string }>(root: string, relativeDirectory: string, schema: { parse(value: unknown): T }) {
  const items: T[] = [];
  let invalidCount = 0;
  let directory = root;
  for (const segment of relativeDirectory.split("/")) {
    directory = path.join(directory, segment);
    try {
      if (!(await fs.lstat(directory)).isDirectory()) return { items, invalidCount: 1 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { items, invalidCount };
      throw error;
    }
  }
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (!entry.name.endsWith(".json")) continue;
    if (!entry.isFile()) { invalidCount++; continue; }
    try {
      const record = schema.parse(await readLocalRecord(path.join(directory, entry.name)));
      if (`${record.id}.json` !== entry.name) throw new Error("Filename differs from record ID.");
      items.push(record);
    } catch {
      invalidCount++;
    }
  }
  return { items, invalidCount };
}

async function readLocalRecord(filePath: string): Promise<unknown> {
  const file = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error("Expected a regular JSON file.");
    const buffer = Buffer.alloc(MAX_RECORD_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_RECORD_BYTES) throw new Error("Local record is too large.");
    return JSON.parse(buffer.toString("utf8", 0, length));
  } finally {
    await file.close();
  }
}
