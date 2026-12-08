import { z } from "zod";
import { projectWorkspaceReferenceHref, ProjectWorkspaceReferenceSchema } from "@openpond/contracts";
import { readSessionProjectOrigin } from "@openpond/contracts/requests";
import type { RuntimeEvent } from "@openpond/contracts/runtime";
import type { createProjectMemberships } from "../workspace/project-memberships.js";
import { event } from "../utils.js";
import type { ModelToolDefinition } from "./model-tool-registry.js";

export const PROJECT_WORKSPACE_TOOL_INSTRUCTIONS = "Use openpond_workspace_resources to find linked datasets, models, graders, benchmarks and retained runs in this chat's Project. Use its exact Markdown links inline when naming resources. When the user asks to show or open a specific resource, look it up, then call the tool with the returned ID and open=true. Opening a Model lets the workspace show its related inputs and results automatically. If multiple resources share a name, use the requested revision or ask the user. Model lookup is sorted by verified creation time where available. Latest folder datasets are sorted by update time. The tool reads metadata and opens views only. Use the official CLI for detailed status and evidence.";

const argsSchema = z.object({
  kind: ProjectWorkspaceReferenceSchema.shape.kind,
  search: z.string().trim().max(240).optional(),
  id: z.string().trim().max(500).optional(),
  open: z.boolean().optional(),
}).strict();

export function createProjectWorkspaceTool(
  lookup: ReturnType<typeof createProjectMemberships>["chatWorkspaceResources"],
  appendEvent: (event: RuntimeEvent) => Promise<unknown>,
): ModelToolDefinition {
  return {
    name: "openpond_workspace_resources",
    description: "Find resources in this chat's verified Project and return clickable inline badge links. Open one exact result in its workspace card on request. Reads metadata only.",
    parameters: { type: "object", additionalProperties: false, required: ["kind"], properties: {
      kind: { type: "string", enum: ProjectWorkspaceReferenceSchema.shape.kind.options },
      search: { type: "string", description: "Optional name or ID substring." },
      id: { type: "string", description: "Exact ID from a lookup result. Required when opening." },
      open: { type: "boolean", description: "Reveal the exact resource in the workspace when the user asks to see it." },
    } },
    enabled: ({ session }) => !session.systemKind && !session.subagentRunId && Boolean(readSessionProjectOrigin(session)),
    execute: async ({ session, turnId, callId, args, signal }) => {
      if (session.systemKind || session.subagentRunId) throw new Error("Workspace navigation belongs to the visible Project chat.");
      const { kind, search, id, open } = argsSchema.parse(args);
      if (open && !id) throw new Error("Look up the exact resource ID before opening it.");
      const all = await lookup(session, kind, signal);
      const words = search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      const matches = all.filter(row => id ? row.ref.id === id : words.every(word => `${row.name} ${row.ref.id}`.toLowerCase().includes(word)));
      const selection = open && matches.length === 1 ? matches[0] : null;
      if (open && !selection) throw new Error("The resource could not be resolved uniquely in this Project.");
      if (selection) await appendEvent(event({ sessionId: session.id, turnId, name: "workspace_action_result",
        source: "server", action: "open_project_resource", data: selection.ref }));
      const items = matches.slice(0, 12).map(({ ref, name, ...metadata }) => ({ name, ...metadata, id: ref.id, revision: ref.revision,
        location: ref.location, markdown: `[${name.replace(/[\\[\]\r\n]/g, " ")}](${projectWorkspaceReferenceHref(ref)})` }));
      return { toolCallId: callId, name: "openpond_workspace_resources", ok: true,
        contentText: JSON.stringify({ project: readSessionProjectOrigin(session)?.projectKey, count: matches.length, items, openRequested: Boolean(selection) }) };
    },
  };
}
