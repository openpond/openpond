import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { loadOpenPondProfileLibrary } from "@openpond/cloud";
import { OpenPondProfileRefSchema } from "@openpond/contracts";
import {
  materializeHostedProfileAgentSource, prepareHostedProfileAgentSource,
} from "@openpond/cloud/profile/hosted-agent-materialization";
import { resolveOpenPondSandboxClient } from "./sandboxes.js";

const request = z.object({
  teamId: z.string().trim().min(1),
  ref: OpenPondProfileRefSchema,
  agentId: z.string().min(1),
  actionId: z.string().min(1).optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

const publishing = new Set<string>();

// Publish one Agent package without syncing other agents, workflows or datasets.
export async function activityPublication(payload: unknown) {
  const { teamId, ref, agentId, actionId, digest } = request.parse(payload);
  const library = await loadOpenPondProfileLibrary();
  const matches = (other: typeof ref | null | undefined) => other?.repositoryId === ref.repositoryId &&
    other.profileId === ref.profileId && other.source === ref.source;
  const profile = library.profiles.find(item => matches(item.ref))?.state;
  const agent = profile?.agents.find(item => item.id === agentId && item.enabled);
  if (!matches(library.lastUsed) || !profile?.sourcePath || profile.error || !agent || profile.activeProfile !== ref.profileId) {
    throw new Error("The selected profile or agent changed. Refresh Activity and try again.");
  }
  const root = await realpath(profile.sourcePath);
  const folder = path.resolve(root, agent.path);
  if (!folder.startsWith(root + path.sep) || folder.endsWith(path.sep + "agent.ts") || await realpath(folder) !== folder) {
    throw new Error("Publish requires a separate agent package inside the selected profile.");
  }
  const actions = profile.actionCatalog.filter(item => item.agentId === agentId);
  if (actionId && !actions.some(item => item.id === actionId)) throw new Error("The selected action changed. Refresh Activity.");
  const client = await resolveOpenPondSandboxClient();
  const team = (await client.listOrganizations()).find(item => item.teamId === teamId);
  if (!team) throw new Error("Select a workspace you can access before publishing.");
  const teamName = team.displayName || team.name;
  const key = JSON.stringify([teamId, ref.profileId, agentId]);
  if (publishing.has(key)) throw new Error("This agent is already being prepared or published.");
  publishing.add(key);
  try {
    const review = ({ upload, agentSdk }: Awaited<ReturnType<typeof prepareHostedProfileAgentSource>>) => {
      if (!agentSdk.generatedManifestPath) throw new Error("Choose an Agent SDK package with a generated manifest.");
      const hash = createHash("sha256").update(JSON.stringify([teamId, teamName, ref, agentId, agent.name, actionId]));
      for (const entry of upload.entries) hash.update(entry.path).update("\0").update(entry.contentsBase64).update("\0");
      return {
        digest: hash.digest("hex"), teamName, agentName: agent.name,
        actions: actions.map(action => action.id), mcp: actions.some(action => action.mcp?.enabled),
        files: upload.entries.map(entry => entry.path), bytes: upload.totalBytes,
      };
    };
    if (!digest) return review(await prepareHostedProfileAgentSource({ state: profile, agentId }));
    const hosted = await client.profile.get({ teamId }) ?? await client.profile.ensureHosted({ teamId });
    if (hosted.project.teamId !== teamId) throw new Error("The cloud profile belongs to a different workspace.");
    const materialized = await materializeHostedProfileAgentSource({
      client, teamId, profileProjectId: hosted.project.id, profileName: ref.profileId,
      state: profile, agentId, sourceRef: profile.git?.branch || "main",
      localHead: profile.git?.dirty ? null : profile.git?.head ?? null,
      hostedHead: hosted.sourceUpload?.sourceCommitSha ?? null,
      verifyUpload(source) {
        if (review(source).digest !== digest) throw new Error("The package changed. Review the files again before publishing.");
      },
    });
    const id = materialized.runtimeAgentId;
    const sha = materialized.sourceCommitSha;
    if (!id || !sha) throw new Error("The uploaded package did not return a cloud agent and revision.");
    let plan = await client.agents.sourceDeployPlan(id, { teamId });
    if (!plan.canDeploy && plan.blockedReasons.some(reason => /^(build|validation)_status/.test(reason))) {
      const checks = await client.agents.requestSourceChecks(id, {
        teamId, sourceRef: materialized.sourceRef, baseSha: sha,
        checkKind: "all", dispatch: "coding_core",
      });
      if (checks.dispatchResult?.status !== "completed") throw new Error(checks.dispatchResult?.error || "Cloud checks have not completed.");
      plan = await client.agents.sourceDeployPlan(id, { teamId });
    }
    if (!plan.canDeploy || !plan.source.manifestHash || plan.source.sourceCommitSha !== sha) {
      throw new Error("Cloud publication blocked by " + (plan.blockedReasons.join(", ") || "a different source revision") + ".");
    }
    const result = await client.agents.publishSource(id, {
      teamId, expectedSourceCommitSha: sha, expectedManifestHash: plan.source.manifestHash,
    });
    return { agentId: result.agent.id, teamName, sourceCommitSha: sha, publishedAt: result.publishedAt };
  } catch (error) {
    if (error instanceof Error && error.message.includes("placement_unavailable")) {
      throw new Error("Cloud validation could not start a sandbox in " + teamName + ". The agent was uploaded but has no new published version.");
    }
    throw error;
  } finally {
    publishing.delete(key);
  }
}
