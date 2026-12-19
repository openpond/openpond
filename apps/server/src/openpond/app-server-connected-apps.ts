import {
  createOpenPondSandboxClient,
  normalizeSandboxApiUrl,
} from "@openpond/cloud/sandbox/client";
import type {
  SandboxIntegrationConnection,
  SandboxIntegrationConnectionStatusFilter,
  SandboxIntegrationConnectionsResponse,
} from "@openpond/cloud/sandbox/types";
import { DRIVE_FILE_SCOPE } from "@openpond/contracts/connected-apps";
import { loadOpenPondAccountContext } from "@openpond/runtime";

export async function listAppServerIntegrationConnections(input: {
  teamId?: string;
  status?: SandboxIntegrationConnectionStatusFilter;
}): Promise<{
  teamId: string | null;
  connections: SandboxIntegrationConnection[];
  remoteMcpTools?: SandboxIntegrationConnectionsResponse["remoteMcpTools"];
}> {
  const context = await loadOpenPondAccountContext();
  const apiKey =
    process.env.OPENPOND_SANDBOX_API_KEY?.trim() ||
    process.env.OPENPOND_API_KEY?.trim() ||
    context.token?.trim();
  if (!apiKey) {
    throw new Error(
      "OpenPond account API key is required to resolve connected apps.",
    );
  }
  const sandboxApiUrl = process.env.OPENPOND_SANDBOX_API_URL?.trim();
  const client = createOpenPondSandboxClient({
    apiKey,
    ...(sandboxApiUrl
      ? { sandboxApiUrl: normalizeSandboxApiUrl(sandboxApiUrl, { apiBaseUrl: sandboxApiUrl }) }
      : { baseUrl: context.apiBaseUrl }),
  });
  const status = input.status ?? "active";
  const teamId = input.teamId?.trim();
  if (!teamId) return {teamId: null, connections: []};
  const result = await client.integrationConnections({teamId, status});
  return scopedAppConnections(teamId, result);
}

// Intersect the hosted catalog with the read operations supported by this client.
// Never promote a team installation or a missing catalog entry to personal consent.
export function scopedAppConnections(teamId: string, result: SandboxIntegrationConnectionsResponse) {
  if (result.teamId !== teamId) throw new Error("Connected apps returned a different workspace.");
  const drive = result.remoteApps?.find(app => app.id === "drive");
  const driveReady = Boolean(drive?.available && drive.capabilities.includes("drive.file.read") &&
    drive.operations.includes("drive.files.search") && drive.operations.includes("drive.file.read"));
  const writeReady = Boolean(drive?.capabilities.includes("drive.file.write") &&
    ["drive.file.create", "drive.file.replace", "drive.file.update"].every(op => drive.operations.includes(op)));
  const gmail = result.remoteApps?.find(app => app.id === "gmail");
  const gmailReady = Boolean(gmail?.available && gmail.capabilities.includes("gmail.thread.read") &&
    gmail.operations.includes("gmail.threads.search") && gmail.operations.includes("gmail.thread.read"));
  return {
    teamId,
    gmailReady,
    driveReady: driveReady && writeReady,
    remoteMcpTools: result.remoteMcpTools ?? [],
    connections: result.connections.filter(row => row.teamId === teamId &&
      (row.provider !== "drive" || (row.ownedByCurrentUser && driveReady && writeReady && row.scopes.includes(DRIVE_FILE_SCOPE))) &&
      (row.provider !== "gmail" || (row.ownedByCurrentUser && gmailReady))),
  };
}
