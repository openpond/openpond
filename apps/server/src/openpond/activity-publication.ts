import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { createOpenPondSandboxClient, loadOpenPondProfileLibrary, openPondOrganizationWorkspaceKind } from "@openpond/cloud";
import { OpenPondProfileRefSchema } from "@openpond/contracts";
import {
  materializeHostedProfileAgentSource, prepareHostedProfileAgentSource,
} from "@openpond/cloud/profile/hosted-agent-materialization";
import { loadAuthenticatedOpenPondAccountContext } from "@openpond/runtime";

const request = z.object({
  teamId: z.string().trim().min(1),
  audience: z.enum(["member", "team"]).default("member"),
  ref: OpenPondProfileRefSchema,
  agentId: z.string().min(1),
  actionId: z.string().min(1).optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

const publishing = new Set<string>();

// Publish one Agent package without syncing other agents, workflows or datasets.
export async function activityPublication(payload: unknown) {
  const { teamId, ref, agentId, actionId, digest, audience } = request.parse(payload);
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
  const context = await loadAuthenticatedOpenPondAccountContext();
  const actorId = context.accountState.profile?.id;
  if (!actorId || !context.token || context.accountState.state !== "signed_in") throw new Error("Sign in to publish an agent.");
  const client = createOpenPondSandboxClient({ apiKey: context.token, baseUrl: context.apiBaseUrl });
  const team = (await client.listOrganizations()).find(item => item.teamId === teamId && item.status === "active");
  const workspaceKind = openPondOrganizationWorkspaceKind(team);
  if (!team || !workspaceKind) throw new Error("Select a workspace you can access before publishing.");
  const memberProfile = workspaceKind === "shared" && audience === "member";
  if (audience === "team" && (team.role === "member" || workspaceKind !== "shared"))
    throw new Error("Only a team owner or admin can publish to a shared team Profile.");
  const scope = memberProfile ? { teamId, audience: "member" as const } : { teamId };
  const existing = await client.profile.get(scope);
  const teamName = audience === "team" ? team.displayName || team.name : "My Profile in " + (team.displayName || team.name);
  const key = JSON.stringify([actorId, teamId, audience, ref.profileId, agentId]);
  if (publishing.has(key)) throw new Error("This agent is already being prepared or published.");
  publishing.add(key);
  try {
    const review = ({ upload, agentSdk }: Awaited<ReturnType<typeof prepareHostedProfileAgentSource>>) => {
      if (!agentSdk.generatedManifestPath) throw new Error("Choose an Agent SDK package with a generated manifest.");
      const hash = createHash("sha256").update(JSON.stringify([context.apiBaseUrl, actorId, teamId, teamName, audience, existing?.project.id, ref, agentId, agent.name, actionId]));
      for (const entry of upload.entries) hash.update(entry.path).update("\0").update(entry.contentsBase64).update("\0");
      return {
        digest: hash.digest("hex"), audience, teamName, agentName: agent.name,
        actions: actions.map(action => action.id), mcp: actions.some(action => action.mcp?.enabled),
        files: upload.entries.map(entry => entry.path), bytes: upload.totalBytes,
      };
    };
    const preview = review(await prepareHostedProfileAgentSource({ state: profile, agentId }));
    if (!digest) return preview;
    if (digest !== preview.digest) throw new Error("The package or destination changed. Review it again.");
    const hosted = existing ?? await client.profile.ensureHosted(scope);
    if (hosted.project.teamId !== teamId || (memberProfile && (hosted.project.createdByUserId !== actorId ||
        !hosted.project.normalizedSourceIdentity.startsWith("openpond-member-profile:"))))
      throw new Error("The selected Profile is unavailable. Nothing was uploaded.");
    if (memberProfile) {
      const pinned = { ...scope, projectId: hosted.project.id };
      const current = await client.profile.get(pinned);
      if (current?.project.id !== pinned.projectId || current.project.createdByUserId !== actorId)
        throw new Error("The private Profile changed. Review the destination again.");
    }
    const materialized = await materializeHostedProfileAgentSource({
      client, teamId, memberProfile, profileProjectId: hosted.project.id, profileName: ref.profileId,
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
