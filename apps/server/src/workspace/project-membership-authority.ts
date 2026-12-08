import { createHash } from "node:crypto";
import { createOpenPondSandboxClient, loadGlobalConfig, openPondOrganizationWorkspaceKind } from "@openpond/cloud";
import { OpenPondApiError } from "@openpond/cloud/api/core";
import type { OpenPondOrganization } from "@openpond/cloud/sandbox/types";
import { ProjectMembershipScopeSchema, type ProjectMembershipScope } from "@openpond/contracts";
import { deleteLocalRecord, getLocalRecord, putLocalRecord } from "@openpond/persistence";
import { loadAuthenticatedOpenPondAccountContext, loadOpenPondAccountContext } from "@openpond/runtime";
import { OpenPondTrainingProjectClient, OpenPondTrainingProjectError } from "openpond-sdk/training-projects";
import { ProjectMembershipError } from "./project-membership-store.js";
import { readHostedProjectChatOverview, type HostedProjectChatInputs } from "./project-chat-overview.js";

const clean = (value: string | null | undefined) => value?.trim() || null;

export const membershipAuthorityChanged = () =>
  new ProjectMembershipError(409, "The active profile, account, or workspace changed. Reopen the project.");

export function projectCloudError(error: unknown, message: string) {
  if (error instanceof ProjectMembershipError) return error;
  if (error instanceof OpenPondApiError && error.status >= 400 && error.status < 500) {
    return new ProjectMembershipError(error.status, error.apiMessage || message);
  }
  if (error instanceof OpenPondTrainingProjectError && error.status >= 400 && error.status < 500) {
    return new ProjectMembershipError(error.status, error.message);
  }
  if (error instanceof Error && "status" in error && (error.status === 401 || error.status === 403)) {
    return new ProjectMembershipError(error.status, message);
  }
  return new ProjectMembershipError(503, message);
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function scopeMatches(left: ProjectMembershipScope, right: ProjectMembershipScope) {
  return Object.entries(left).every(([key, value]) => right[key as keyof ProjectMembershipScope] === value);
}

function ownerKey(identity: ProjectMembershipScope) {
  return digest([identity.profileId, identity.profileRepoPath, identity.actorId, identity.accountHandle,
    identity.accountBaseUrl, identity.apiBaseUrl, identity.teamId]);
}

export function createProjectMembershipAuthority(defaultTeam: () => Promise<string | null | undefined>, home: string) {
  let controller = new AbortController();
  let organizationRead: {
    fingerprint: string;
    signal: AbortSignal;
    promise: Promise<OpenPondOrganization[]>;
  } | undefined;

  async function readOrganizations(client: ReturnType<typeof createOpenPondSandboxClient>,
    fingerprint: string, signal: AbortSignal,
  ) {
    // Catalog and membership often open together. Share the concurrent check,
    // then let the next request verify workspace membership again.
    if (organizationRead?.fingerprint === fingerprint && organizationRead.signal === signal) {
      return organizationRead.promise;
    }
    const request = { fingerprint, signal, promise: client.listOrganizations() };
    organizationRead = request;
    try {
      return await request.promise;
    } finally {
      if (organizationRead === request) organizationRead = undefined;
    }
  }

  async function readLocalAuthority() {
    const [context, config, selectedTeamId] = await Promise.all([
      loadOpenPondAccountContext(), loadGlobalConfig(), defaultTeam().then(clean),
    ]);
    const account = context.accountState.activeProfile;
    const local = {
      profileId: config.openpondProfile?.profile ?? "default",
      profileRepoPath: config.openpondProfile?.repoPath ?? null,
      accountHandle: context.token ? clean(account?.handle) : null,
      accountBaseUrl: context.token ? clean(account?.baseUrl) : null,
      apiBaseUrl: context.token ? clean(context.apiBaseUrl) : null,
    };
    return { context, local, selectedTeamId, fingerprint: digest([context.token, local, selectedTeamId]) };
  }

  async function retainedLocalAuthority() {
    const { signal } = controller;
    const active = await readLocalAuthority();
    const key = `desktop-project-owner:${active.fingerprint}`;
    const identity = active.context.token
      ? ProjectMembershipScopeSchema.safeParse(getLocalRecord(home, "client_preferences", key)?.value).data
      : { ...active.local, actorId: null, teamId: null };
    if (!identity || signal.aborted) return null;
    async function assertCurrent() {
      if (signal.aborted || (await readLocalAuthority()).fingerprint !== active.fingerprint) throw membershipAuthorityChanged();
    }
    await assertCurrent();
    return { scope: identity, ownerKey: ownerKey(identity), cloud: null, training: null, workspaceKind: null, signal, assertCurrent,
      apiBaseUrl: active.context.apiBaseUrl, teamId: identity.teamId, readChatOverview: undefined };
  }

  async function authorizeLocal(scope: ProjectMembershipScope) {
    const retained = await retainedLocalAuthority();
    if (!retained || !scopeMatches(retained.scope, scope)) throw membershipAuthorityChanged();
    return retained;
  }

  async function authorize(scope: ProjectMembershipScope) {
    const { signal } = controller;
    if (signal.aborted) throw membershipAuthorityChanged();
    const active = await readLocalAuthority();
    const key = `desktop-project-owner:${active.fingerprint}`;
    const revoke = () => { if (getLocalRecord(home, "client_preferences", key)) deleteLocalRecord(home, "client_preferences", key); };
    const { selectedTeamId } = active;
    const context = await loadAuthenticatedOpenPondAccountContext().catch(error => {
      if (signal.aborted || error instanceof Error && error.message === "openpond_account_authority_changed") {
        throw membershipAuthorityChanged();
      }
      const failure = projectCloudError(error, "Verify the OpenPond account before accessing project resources.");
      if ([401, 403].includes(failure.status)) revoke();
      throw failure;
    });
    if (signal.aborted || active.context.token !== context.token || active.context.apiBaseUrl !== context.apiBaseUrl) {
      throw membershipAuthorityChanged();
    }
    const account = context.accountState;
    const signedIn = account.state === "signed_in";
    if (account.state === "auth_error" || signedIn && (!context.token || !account.profile?.id)) {
      revoke();
      throw new ProjectMembershipError(403, "Verify the OpenPond account before accessing project resources.");
    }
    const client = signedIn && context.token
      ? createOpenPondSandboxClient({ apiKey: context.token, baseUrl: context.apiBaseUrl })
      : null;
    let organization: OpenPondOrganization | undefined;
    if (client) {
      const organizations = await readOrganizations(client, active.fingerprint, signal).catch(error => {
        if (signal.aborted) throw membershipAuthorityChanged();
        const failure = projectCloudError(error, "OpenPond could not verify access to this workspace.");
        if ([401, 403].includes(failure.status)) revoke();
        throw failure;
      });
      const activeOrganizations = organizations.filter(organization => organization.status === "active");
      if (selectedTeamId) {
        organization = activeOrganizations.find(item => item.teamId === selectedTeamId);
        if (!organization) {
          revoke();
          throw new ProjectMembershipError(403, "The selected OpenPond workspace is unavailable.");
        }
      } else {
        const personal = activeOrganizations.filter(item => item.role === "owner" && openPondOrganizationWorkspaceKind(item) === "personal");
        if (personal.length === 1) organization = personal[0];
      }
    }
    const teamId = clean(organization?.teamId);
    const identity = {
      profileId: active.local.profileId,
      profileRepoPath: active.local.profileRepoPath,
      actorId: signedIn ? clean(account.profile?.id) : null,
      accountHandle: signedIn ? clean(account.activeProfile?.handle) : null,
      accountBaseUrl: signedIn ? clean(account.activeProfile?.baseUrl) : null,
      apiBaseUrl: signedIn ? clean(account.apiBaseUrl) : null,
      teamId,
    } satisfies ProjectMembershipScope;
    if (signal.aborted || !scopeMatches(identity, scope)) {
      throw membershipAuthorityChanged();
    }

    async function assertCurrent() {
      if (signal.aborted || (await readLocalAuthority()).fingerprint !== active.fingerprint) {
        throw membershipAuthorityChanged();
      }
    }
    await assertCurrent();
    if (signedIn) {
      const retained = ProjectMembershipScopeSchema.safeParse(getLocalRecord(home, "client_preferences", key)?.value).data;
      if (!retained || !scopeMatches(retained, identity)) putLocalRecord(home, "client_preferences", key, identity);
    }
    const training = context.token && signedIn && teamId
      ? new OpenPondTrainingProjectClient({ apiKey: context.token, baseUrl: context.apiBaseUrl, teamId }) : null;
    const chatConnection = context.token && signedIn && teamId
      ? { apiKey: context.token, baseUrl: context.apiBaseUrl, teamId } : null;
    return { ownerKey: ownerKey(identity), cloud: client && teamId ? { client, teamId } : null, training,
      apiBaseUrl: context.apiBaseUrl, teamId, workspaceKind: openPondOrganizationWorkspaceKind(organization), signal, assertCurrent,
      readChatOverview: chatConnection ? (projectId: string, readSignal: AbortSignal, inputs: HostedProjectChatInputs) =>
        readHostedProjectChatOverview(chatConnection, projectId, readSignal, inputs) : undefined,
    };
  }

  return {
    authorize,
    authorizeLocal,
    retainedLocalAuthority,
    beforeAuthorityChange() { controller.abort(); },
    afterAuthorityChange() { controller = new AbortController(); },
  };
}

export type ProjectMembershipAccess = Awaited<ReturnType<ReturnType<typeof createProjectMembershipAuthority>["authorize"]>>;
