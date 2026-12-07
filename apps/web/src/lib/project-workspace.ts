import type { ClientConnection } from "../api";
import { api } from "../api";
import { normalizeOpenPondOrganization } from "./cloud-project-utils";
import { personalModelWorkspaceId } from "./hosted-model-scope";
import { canManageOpenPondOrganization, type OpenPondOrganization } from "./organization-types";

export function projectWorkspaceOrganization(
  organizations: readonly OpenPondOrganization[],
  defaultTeamId: string | null | undefined,
): OpenPondOrganization | null {
  const teamId = defaultTeamId ?? personalModelWorkspaceId(organizations);
  return organizations.find(item => item.teamId === teamId && item.status === "active") ?? null;
}

export async function requireProjectWorkspaceAccess(
  connection: ClientConnection,
  teamId: string,
): Promise<OpenPondOrganization> {
  const { organizations } = await api.organizations(connection);
  const organization = organizations.map(normalizeOpenPondOrganization)
    .find(item => item?.teamId === teamId && item.status === "active");
  if (!organization || !canManageOpenPondOrganization(organization)) {
    throw new Error("Select a workspace where you have permission to manage cloud projects.");
  }
  return organization;
}
