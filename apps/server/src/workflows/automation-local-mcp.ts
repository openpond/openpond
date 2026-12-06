import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parseToml } from "@openpond/persistence";
import { remoteDeviceCanonicalContent } from "@openpond/contracts";
import type { McpServer } from "@agentclientprotocol/sdk";
import { z } from "zod";
import { SessionMcp } from "../acp-agent/mcp.js";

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

export async function resolveLocalAutomationMcp(connection: string, operation: string) {
  const filename = path.join(process.env.CODEX_HOME?.trim() || path.join(homedir(), ".codex"), "config.toml");
  const config = z.object({ mcp_servers: z.record(z.string(), z.unknown()).optional() })
    .parse(parseToml(await readFile(filename, "utf8"), filename).value);
  const server = configuredServer.parse(config.mcp_servers?.[connection]);
  if (!server.enabled || (server.enabled_tools && !server.enabled_tools.includes(operation)) || server.disabled_tools.includes(operation)) {
    throw new Error("The local MCP configuration does not allow this automation tool.");
  }
  let transport: McpServer;
  if ("url" in server) {
    const endpoint = new URL(server.url);
    if (endpoint.username || endpoint.password || (endpoint.protocol !== "https:" &&
      !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)))) {
      throw new Error("Use an HTTPS MCP endpoint or a local loopback MCP server.");
    }
    const auth = server.bearer_token_env_var ? configuredValues({ Authorization: server.bearer_token_env_var }).Authorization : undefined;
    const headers = { ...server.http_headers, ...configuredValues(server.env_http_headers), ...(auth ? { Authorization: `Bearer ${auth}` } : {}) };
    transport = { name: connection, type: "http", url: endpoint.href, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) };
  } else {
    const values = { ...configuredValues(Object.fromEntries(server.env_vars.map((name) => [name, name]))), ...server.env };
    transport = { name: connection, command: server.command, args: server.args, env: Object.entries(values).map(([name, value]) => ({ name, value })) };
  }
  const pin = createHash("sha256").update(remoteDeviceCanonicalContent(server)).digest("hex");
  return { transport, pin };
}

export async function runLocalAutomationMcp(input: {
  connection: string; operation: string; args: Record<string, unknown>; pin: string; readOnly: boolean; cwd: string; callId: string;
}) {
  const { transport, pin } = await resolveLocalAutomationMcp(input.connection, input.operation);
  if (pin !== input.pin) throw new Error("The MCP server configuration changed. Review and publish the automation again.");
  const mcp = new SessionMcp([transport], input.cwd);
  try {
    await mcp.connect();
    return await mcp.callApprovedTool({ server: input.connection, name: input.operation, args: input.args,
      readOnly: input.readOnly, callId: input.callId, signal: AbortSignal.timeout(30_000) });
  } finally {
    await mcp.close();
  }
}
