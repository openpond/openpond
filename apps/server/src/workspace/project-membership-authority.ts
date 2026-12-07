import { createHash } from "node:crypto";
import { createOpenPondSandboxClient, loadGlobalConfig } from "@openpond/cloud";
import { OpenPondApiError } from "@openpond/cloud/api/core";
import type { ProjectMembershipScope } from "@openpond/contracts";
import { loadAuthenticatedOpenPondAccountContext, loadOpenPondAccountContext } from "@openpond/runtime";
import { ProjectMembershipError } from "./project-membership-store.js";

const clean = (value: string | null | undefined) => value?.trim() || null;

export const membershipAuthorityChanged = () =>
  new ProjectMembershipError(409, "The active profile, account, or workspace changed. Reopen the project.");

export function projectCloudError(error: unknown, message: string) {
  if (error instanceof ProjectMembershipError) return error;
  if (error instanceof OpenPondApiError && error.status >= 400 && error.status < 500) {
    return new ProjectMembershipError(error.status, error.apiMessage || message);
  }
  if (error instanceof Error && "status" in error && (error.status === 401 || error.status === 403)) {
    return new ProjectMembershipError(error.status, message);
  }
  return new ProjectMembershipError(503, message);
}

export function createProjectMembershipAuthority(defaultTeam: () => Promise<string | null | undefined>) {
  let controller = new AbortController();

  async function authorize(scope: ProjectMembershipScope) {
    const { signal } = controller;
    if (signal.aborted) throw membershipAuthorityChanged();
    const [context, config, selectedTeamId] = await Promise.all([
      loadAuthenticatedOpenPondAccountContext(), loadGlobalConfig(), defaultTeam().then(clean),
    ]).catch(error => {
      if (signal.aborted || error instanceof Error && error.message === "openpond_account_authority_changed") {
        throw membershipAuthorityChanged();
      }
      throw projectCloudError(error, "Verify the OpenPond account before accessing project resources.");
    });
    const account = context.accountState;
    const signedIn = account.state === "signed_in";
    if (account.state === "auth_error" || signedIn && (!context.token || !account.profile?.id)) {
      throw new ProjectMembershipError(403, "Verify the OpenPond account before accessing project resources.");
    }
    const client = signedIn && context.token
      ? createOpenPondSandboxClient({ apiKey: context.token, baseUrl: context.apiBaseUrl })
      : null;
    let teamId: string | null = null;
    if (client) {
      const organizations = await client.listOrganizations().catch(error => {
        if (signal.aborted) throw membershipAuthorityChanged();
        throw projectCloudError(error, "OpenPond could not verify access to this workspace.");
      });
      const active = organizations.filter(organization => organization.status === "active");
      if (selectedTeamId) {
        if (!active.some(organization => organization.teamId === selectedTeamId)) {
          throw new ProjectMembershipError(403, "The selected OpenPond workspace is unavailable.");
        }
        teamId = selectedTeamId;
      } else {
        const personal = active.filter(organization => organization.role === "owner" &&
          (organization.workspaceKind === "personal" || organization.kind === "personal_default" || organization.isPersonalDefault === true));
        teamId = personal.length === 1 ? clean(personal[0]?.teamId) : null;
      }
    }
    const identity = {
      profileId: config.openpondProfile?.profile ?? "default",
      profileRepoPath: config.openpondProfile?.repoPath ?? null,
      actorId: signedIn ? clean(account.profile?.id) : null,
      accountHandle: signedIn ? clean(account.activeProfile?.handle) : null,
      accountBaseUrl: signedIn ? clean(account.activeProfile?.baseUrl) : null,
      apiBaseUrl: signedIn ? clean(account.apiBaseUrl) : null,
      teamId,
    } satisfies ProjectMembershipScope;
    if (signal.aborted || Object.entries(identity).some(([key, value]) => scope[key as keyof ProjectMembershipScope] !== value)) {
      throw membershipAuthorityChanged();
    }

    async function assertCurrent() {
      const [current, currentConfig, currentSelectedTeam] = await Promise.all([
        loadOpenPondAccountContext(), loadGlobalConfig(), defaultTeam().then(clean),
      ]);
      if (signal.aborted || current.token !== context.token ||
        current.apiBaseUrl !== context.apiBaseUrl ||
        current.accountState.activeProfile?.handle !== account.activeProfile?.handle ||
        current.accountState.activeProfile?.baseUrl !== account.activeProfile?.baseUrl ||
        (currentConfig.openpondProfile?.profile ?? "default") !== identity.profileId ||
        (currentConfig.openpondProfile?.repoPath ?? null) !== identity.profileRepoPath || currentSelectedTeam !== selectedTeamId) {
        throw membershipAuthorityChanged();
      }
    }
    const ownerKey = createHash("sha256").update(JSON.stringify([
      identity.profileId, identity.profileRepoPath, identity.actorId, identity.accountHandle, identity.accountBaseUrl,
      identity.apiBaseUrl, identity.teamId,
    ])).digest("hex");
    return { ownerKey, cloud: client && teamId ? { client, teamId } : null, signal, assertCurrent };
  }

  return {
    authorize,
    beforeAuthorityChange() { controller.abort(); },
    afterAuthorityChange() { controller = new AbortController(); },
  };
}

export type ProjectMembershipAccess = Awaited<ReturnType<ReturnType<typeof createProjectMembershipAuthority>["authorize"]>>;
