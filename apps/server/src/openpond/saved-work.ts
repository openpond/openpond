import {
  CreateHostedSavedWorkRequestSchema,
  type DesktopHostedSavedWorkResponse,
  HostedSavedWorkResponseSchema,
  UpdateHostedSavedWorkRequestSchema,
  type CreateHostedSavedWorkRequest,
} from "@openpond/contracts";
import { createOpenPondSandboxClient, openPondOrganizationWorkspaceKind } from "@openpond/cloud";
import { loadAuthenticatedOpenPondAccountContext, loadOpenPondAccountContext } from "@openpond/runtime";
import { AccountRequestError, createCapturedOpenPondPublicApiClient } from "./account-public-api-client.js";
import { requestOpenPondPublicApi } from "./sandboxes.js";

export class SavedWorkScopeError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function createDesktopSavedWork(defaultTeam: () => Promise<string | null>) {
  async function capture(loadContext = loadOpenPondAccountContext) {
    const [context, selected] = await Promise.all([loadContext(), defaultTeam()]);
    const token = context.token?.trim();
    if (!token || context.accountState.state !== "signed_in")
      throw new SavedWorkScopeError(401, "Sign in to view hosted schedules.");
    const organizations = await createOpenPondSandboxClient({ apiKey: token, baseUrl: context.apiBaseUrl }).listOrganizations();
    const teams = new Map(organizations.filter(item => item.status === "active" &&
      (item.teamId === selected || openPondOrganizationWorkspaceKind(item) === "personal")).map(item => [item.teamId, item.displayName]));
    async function assertCurrent() {
      const [current, teamId] = await Promise.all([loadOpenPondAccountContext(), defaultTeam()]);
      if (current.token?.trim() !== token || current.apiBaseUrl !== context.apiBaseUrl || teamId !== selected ||
        current.accountState.activeProfile?.handle !== context.accountState.activeProfile?.handle ||
        current.accountState.activeProfile?.baseUrl !== context.accountState.activeProfile?.baseUrl)
        throw new SavedWorkScopeError(409, "The account or workspace changed. Reopen Automations.");
    }
    const client = (teamId: string) => createCapturedOpenPondPublicApiClient(context, teamId);
    return { context, selected, teams, client, assertCurrent };
  }

  async function inventory(access: Awaited<ReturnType<typeof capture>>) {
    const inventories = await Promise.all([...access.teams].map(async ([teamId, workspaceName]) => {
      try {
        const payload = HostedSavedWorkResponseSchema.parse(await access.client(teamId).request({ path: "/saved-work", redirect: "error" }));
        return { teamId, workspaceName, payload };
      } catch (error) {
        // Membership can include a personal workspace outside a team key's authority.
        // Never suppress a denial for the selected workspace or a failed primary read.
        if (access.selected && access.teams.has(access.selected) && teamId !== access.selected &&
          error instanceof AccountRequestError && error.status === 403 && error.code === "api_key_scope_denied")
          return null;
        throw error;
      }
    }));
    return inventories.filter(item => item !== null);
  }

  async function mutateSchedule(scheduleId: string, teamId: string | null, method: "POST" | "PATCH" | "DELETE", body?: Record<string, unknown>) {
    const access = await capture();
    let destination = teamId;
    if (!destination) {
      const inventories = await inventory(access);
      const matches = inventories.filter(({ payload }) => payload.definitions.some(item => item.schedules.some(schedule => schedule.id === scheduleId)));
      if (matches.length !== 1) throw new SavedWorkScopeError(404, "This schedule is unavailable. Reopen it from Automations.");
      destination = matches[0]!.teamId;
    }
    if (!access.teams.has(destination))
      throw new SavedWorkScopeError(403, "This schedule's workspace is unavailable. Reopen it from Automations.");
    await access.assertCurrent();
    return access.client(destination).request({
      path: `/saved-work/schedules/${encodeURIComponent(scheduleId)}${method === "POST" ? "/run" : ""}`, method, body, redirect: "error",
    });
  }

  return {
    async draftRequest(scope: { teamId: string; actorId: string }, request: {
      path: string; method?: "GET" | "POST" | "PATCH"; body?: Record<string, unknown>;
      idempotencyKey?: string;
    }) {
      const access = await capture(loadAuthenticatedOpenPondAccountContext);
      if (!access.teams.has(scope.teamId) || access.context.accountState.profile?.id !== scope.actorId) {
        throw new SavedWorkScopeError(403, "The automation workspace changed. Reopen Activity.");
      }
      await access.assertCurrent();
      const result = await access.client(scope.teamId).request({ ...request, redirect: "error" });
      await access.assertCurrent();
      if (request.path.startsWith("/workflows/agents/connections?") && result && typeof result === "object") {
        return { ...result, webBaseUrl: accountWebOrigin(access.context.accountState.baseUrl) };
      }
      return result;
    },
    async list(): Promise<DesktopHostedSavedWorkResponse> {
      const access = await capture();
      const inventories = await inventory(access);
      await access.assertCurrent();
      return {
        definitions: inventories.flatMap(({ teamId, workspaceName, payload }) =>
          payload.definitions.map(item => ({ ...item, teamId, workspaceName }))),
        runs: inventories.flatMap(({ teamId, payload }) => payload.runs.map(item => ({ ...item, teamId }))),
        asOf: inventories.map(({ payload }) => payload.asOf).sort().at(-1) ?? new Date().toISOString(),
        webBaseUrl: accountWebOrigin(access.context.accountState.baseUrl),
      };
    },
    update(scheduleId: string, teamId: string | null, payload: unknown) {
      return mutateSchedule(scheduleId, teamId, "PATCH", UpdateHostedSavedWorkRequestSchema.parse(payload));
    },
    remove(scheduleId: string, teamId: string | null) { return mutateSchedule(scheduleId, teamId, "DELETE"); },
    run(scheduleId: string, teamId: string | null, clientRequestId: string) {
      return mutateSchedule(scheduleId, teamId, "POST", { clientRequestId });
    },
  };
}

export async function createHostedSavedWork(
  input: CreateHostedSavedWorkRequest
): Promise<Record<string, unknown>> {
  const body = CreateHostedSavedWorkRequestSchema.parse(input);
  return requestOpenPondPublicApi({
    path: "/saved-work",
    method: "POST",
    body,
  });
}

function accountWebOrigin(baseUrl: string | null | undefined): string {
  return baseUrl && URL.canParse(baseUrl) ? new URL(baseUrl).origin : hostedWebBaseUrl();
}

export function hostedWebBaseUrl(
  env: NodeJS.ProcessEnv = process.env
): string {
  const configured =
    env.OPENPOND_HOSTED_WEB_URL?.trim() ||
    env.OPENPOND_SANDBOX_BASE_URL?.trim() ||
    env.OPENPOND_API_URL?.trim() ||
    env.OPENPOND_SANDBOX_API_URL?.trim() ||
    "https://api.openpond.ai";
  const url = new URL(configured);
  if (
    url.hostname === "api.openpond.ai" ||
    url.hostname.endsWith(".api.openpond.ai")
  ) {
    return "https://openpond.ai";
  }
  url.pathname = "";
  url.search = "";
  url.hash = "";
  return url.origin;
}
