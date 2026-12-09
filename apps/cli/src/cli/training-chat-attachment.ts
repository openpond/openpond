type HostedChatResource = { teamId: string; apiOrigin: string } & (
  | { jobId: string; chatSummary?: boolean }
  | { operationId: string; chatSummary?: boolean }
  | { id: string }
  | { modelProjectId: string }
  | { projectResource: { kind: "model"; id: string } | { kind: "dataset"; id: string; release: { id: string; revision: number; contentHash: string } } }
);

async function requestHostedChat(action: string, payload: object, requestOverride?: typeof fetch) {
  const invocationToken = process.env.OPENPOND_CHAT_INVOCATION;
  if (!invocationToken) return null;
  const baseUrl = process.env.OPENPOND_LOCAL_API_URL;
  if (!baseUrl) throw new Error("The chat executor did not supply its local API URL.");
  const local = new URL(baseUrl);
  if (local.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(local.hostname) || local.username || local.password) {
    throw new Error("Chat attachment requires the app's loopback API origin.");
  }
  const request = requestOverride ?? await (await import("./training")).createLocalAuthenticatedRequest(baseUrl, { timeoutMs: 15_000 });
  const response = await request(new URL("/v1/chat-experiments", local), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, invocationToken, payload }), signal: AbortSignal.timeout(15_000), redirect: "error",
  });
  if (!response.ok) throw new Error(`The Desktop chat request failed with HTTP ${response.status}.`);
  return response;
}

export async function readHostedChatProject(scope: { teamId: string; apiOrigin: string }) {
  const response = await requestHostedChat("hosted_project_destination", scope);
  if (!response) return null;
  const { projectId } = await response.json() as { projectId?: unknown };
  if (projectId === null) return null;
  if (typeof projectId !== "string" || !projectId.trim()) throw new Error("The Desktop chat did not identify its Project.");
  return projectId;
}

/** Optional chat projection after a successful hosted operation. Ordinary hosted
 * CLI usage neither starts nor depends on a desktop server. */
export async function attachHostedTrainingToChat(
  input: HostedChatResource,
  dependencies: {request?:typeof fetch;warn?:(message:string)=>void} = {},
): Promise<void> {
  try {
    const action = "projectResource" in input ? "link_hosted_project_resource" : "jobId" in input ? "attach_training"
      : "operationId" in input ? "attach_training_operation" : "modelProjectId" in input ? "attach_model" : "attach_weight_space";
    await requestHostedChat(action, { ...("jobId" in input ? { location: "cloud" } : {}), ...input }, dependencies.request);
  } catch (error) {
    (dependencies.warn ?? console.error)(`Hosted operation succeeded, but chat attachment failed: ${error instanceof Error ? error.message : String(error)}. Use the original reference to inspect the result in the workspace.`);
  }
}
