import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parseToml } from "@openpond/persistence";
import { AutomationMessageDeliverySchema, remoteDeviceCanonicalContent } from "@openpond/contracts";
import type { McpServer } from "@agentclientprotocol/sdk";
import { z } from "zod";

// Listing configured connections and checking a saved operation need no MCP client.
async function createSession(transport: McpServer, cwd: string) {
  const { SessionMcp } = await import("../acp-agent/mcp.js");
  return new SessionMcp([transport], cwd);
}

const namedEntries = z.record(z.string(), z.string()).default({});
const toolPolicy = {
  enabled: z.boolean().default(true),
  enabled_tools: z.array(z.string()).optional(),
  disabled_tools: z.array(z.string()).default([]),
};
const configuredServer = z.union([
  z.object({ ...toolPolicy, url: z.string().url(), http_headers: namedEntries, env_http_headers: namedEntries, bearer_token_env_var: z.string().optional() }),
  z.object({ ...toolPolicy, command: z.string().min(1), args: z.array(z.string()).default([]), env: namedEntries, env_vars: z.array(z.string()).default([]) }),
]);

function configuredValues(names: Record<string, string>) {
  return Object.fromEntries(Object.entries(names).flatMap(([key, name]) => process.env[name] ? [[key, process.env[name]!]] : []));
}

async function localMcpServers() {
  const filename = path.join(process.env.CODEX_HOME?.trim() || path.join(homedir(), ".codex"), "config.toml");
  try {
    return z.object({ mcp_servers: z.record(z.string(), z.unknown()).default({}) })
      .parse(parseToml(await readFile(filename, "utf8"), filename).value).mcp_servers;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function listAutomationMcpConnections() {
  return Object.entries(await localMcpServers()).flatMap(([name, value]) => {
    const server = configuredServer.safeParse(value);
    return server.success && server.data.enabled && /^[\w.-]{1,100}$/.test(name) ? [name] : [];
  }).sort();
}

export async function resolveLocalAutomationMcp(connection: string, operation?: string) {
  const server = configuredServer.safeParse((await localMcpServers())[connection]);
  if (!server.success || !server.data.enabled) throw new Error("Choose an enabled local MCP connection.");
  const { data } = server;
  const allows = (name: string) => (!data.enabled_tools || data.enabled_tools.includes(name)) && !data.disabled_tools.includes(name);
  if (operation && !allows(operation)) {
    throw new Error("The local MCP configuration does not allow this automation tool.");
  }
  let transport: McpServer;
  if ("url" in data) {
    const endpoint = new URL(data.url);
    if (endpoint.username || endpoint.password || (endpoint.protocol !== "https:" &&
      !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)))) {
      throw new Error("Use an HTTPS MCP endpoint or a local loopback MCP server.");
    }
    const auth = data.bearer_token_env_var ? configuredValues({ Authorization: data.bearer_token_env_var }).Authorization : undefined;
    const headers = { ...data.http_headers, ...configuredValues(data.env_http_headers), ...(auth ? { Authorization: `Bearer ${auth}` } : {}) };
    transport = { name: connection, type: "http", url: endpoint.href, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) };
  } else {
    const values = { ...configuredValues(Object.fromEntries(data.env_vars.map((name) => [name, name]))), ...data.env };
    transport = { name: connection, command: data.command, args: data.args, env: Object.entries(values).map(([name, value]) => ({ name, value })) };
  }
  const pin = createHash("sha256").update(remoteDeviceCanonicalContent(data)).digest("hex");
  return { transport, pin, allows };
}

const toolFields = z.object({ properties: z.record(z.string(), z.object({ type: z.string().optional(), items: z.object({ type: z.string().optional() }).optional() })).default({}),
  required: z.array(z.string()).default([]) });

function messageFields(schema: Record<string, unknown>, via: "email" | "slack") {
  const parsed = toolFields.safeParse(schema);
  if (!parsed.success) return;
  const { properties, required } = parsed.data;
  const addresses = via === "email" ? ["to", "recipient", "recipients"] : ["channel", "channel_id", "channelId"];
  const address = addresses.find((name) => properties[name]?.type === "string" ||
    (via === "email" && properties[name]?.type === "array" && properties[name]?.items?.type === "string"));
  const body = ["text", "body", "message", "content"].find((name) => properties[name]?.type === "string");
  const subject = via === "email" && properties.subject?.type === "string" ? "subject" : undefined;
  if (!address || !body || required.some((name) => name !== address && name !== body && name !== subject)) return;
  return { address, body, subject, array: properties[address]?.type === "array" };
}

export async function listAutomationMcpTools(connection: string, cwd: string) {
  const { transport, allows } = await resolveLocalAutomationMcp(connection);
  const mcp = await createSession(transport, cwd);
  try {
    await mcp.connect();
    return mcp.catalog.filter(({ name }) => allows(name)).map(({ name, readOnly, schema }) => ({
      name, readOnly,
      messageKinds: readOnly ? [] : (["email", "slack"] as const).filter((via) => Boolean(messageFields(schema, via))),
    }));
  } finally { await mcp.close(); }
}

export async function dispatchAutomationMessage(input: { delivery: z.infer<typeof AutomationMessageDeliverySchema>; cwd: string; pin: string; callId: string; output: string }) {
  const delivery = AutomationMessageDeliverySchema.parse(input.delivery);
  const { transport, pin } = await resolveLocalAutomationMcp(delivery.connection, delivery.operation);
  if (pin !== input.pin) throw new Error("The MCP server configuration changed. Review and publish the automation again.");
  const mcp = await createSession(transport, input.cwd);
  try {
    await mcp.connect();
    const tool = mcp.catalog.find(({ name, readOnly }) => name === delivery.operation && !readOnly);
    const fields = tool && messageFields(tool.schema, delivery.via);
    if (!fields) throw new Error("The MCP operation no longer accepts the selected destination and message.");
    const args = {
      [fields.address]: fields.array ? [delivery.destination] : delivery.destination,
      [fields.body]: input.output,
      ...(fields.subject ? { [fields.subject]: delivery.subject || "Automation report" } : {}),
    };
    return await mcp.callApprovedTool({ server: delivery.connection, name: delivery.operation, args,
      readOnly: false, callId: input.callId, signal: AbortSignal.timeout(30_000) });
  } finally { await mcp.close(); }
}

export async function runLocalAutomationMcp(input: {
  connection: string; operation: string; args: Record<string, unknown>; pin: string; readOnly: boolean; cwd: string; callId: string;
}) {
  const { transport, pin } = await resolveLocalAutomationMcp(input.connection, input.operation);
  if (pin !== input.pin) throw new Error("The MCP server configuration changed. Review and publish the automation again.");
  const mcp = await createSession(transport, input.cwd);
  try {
    await mcp.connect();
    return await mcp.callApprovedTool({ server: input.connection, name: input.operation, args: input.args,
      readOnly: input.readOnly, callId: input.callId, signal: AbortSignal.timeout(30_000) });
  } finally {
    await mcp.close();
  }
}
