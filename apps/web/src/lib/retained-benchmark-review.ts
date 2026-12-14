import type { ChatContextSelection } from "@openpond/contracts";
import {
  ownsHostedBenchmarkVersion,
  parseEvaluationEnvironmentSeeds,
  type ManagedBenchmarkReview,
} from "@openpond/contracts/resource-setup";
import { canonicalJson } from "openpond-sdk/chat-drafts";
import type { ModelSetupScope } from "./resource-setup-prompt";

export function matchesRetainedBenchmarkReview(
  saved: ChatContextSelection,
  requested: ManagedBenchmarkReview,
  workspace: ModelSetupScope | null,
): boolean {
  const { draft, benchmarkVersion, managedBenchmarkVersions } = saved;
  const evaluation = draft?.evaluationForm;
  if (!draft || !managedBenchmarkVersions || benchmarkVersion?.location !== "cloud" ||
    draft.startingModel?.source !== "trained" || evaluation?.executionLocation !== "hosted" ||
    evaluation.form.mode !== "model" || saved.draftRevision !== requested.expectedRevision ||
    requested.datasetEdits) return false;

  const { candidate, baseline } = requested.versions;
  if (!ownsHostedBenchmarkVersion(candidate, workspace) ||
    (baseline && !ownsHostedBenchmarkVersion(baseline, workspace)) ||
    canonicalJson(managedBenchmarkVersions) !== canonicalJson(requested.versions) ||
    canonicalJson(benchmarkVersion) !== canonicalJson(candidate) ||
    draft.startingModel.trainedVersion.contentHash !== candidate.versionHash) return false;

  const { form } = evaluation;
  const name = requested.name ?? draft.name;
  if (name !== draft.name || name !== form.name ||
    (requested.budget !== undefined && requested.budget !== form.budget) ||
    (requested.outputTokens !== undefined && requested.outputTokens !== form.outputTokens)) return false;

  // Split and sample edits carry edit IDs once a release is pinned. A first
  // selection still needs Native to validate those inputs and resolve its tasks.
  if (!form.release && (requested.split || requested.samples !== undefined)) return false;
  const dataset = requested.dataset;
  if (dataset === null || (dataset && (
    !ownsHostedBenchmarkVersion(dataset, workspace) ||
    !form.release || canonicalJson(dataset.release) !== canonicalJson(form.release) ||
    (dataset.graders && canonicalJson(dataset.graders) !== canonicalJson(form.graderChoices[form.release.contentHash] ?? []))
  ))) return false;

  const protocol = requested.protocol;
  if (protocol?.systemInstructions !== undefined && protocol.systemInstructions !== form.prompt) return false;
  const sampling = protocol?.sampling;
  if (sampling === null && (form.temperature !== undefined || form.topP !== undefined)) return false;
  if (sampling && (sampling.temperature === null || sampling.topP === null ||
    sampling.temperature !== form.temperature || sampling.topP !== form.topP)) return false;

  if (requested.seed !== undefined || protocol?.environmentSeeds !== undefined) {
    try {
      const seeds = parseEvaluationEnvironmentSeeds(protocol?.environmentSeeds?.trim() || String(requested.seed ?? 0));
      if (seeds.join(", ") !== form.seed) return false;
    } catch {
      return false; // Let Native report invalid authored settings.
    }
  }
  return true;
}
