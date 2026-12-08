import { z } from "zod";
import { ProjectWorkspaceReferenceSchema } from "@openpond/contracts";
import { readSessionProjectOrigin } from "@openpond/contracts/requests";
import type { RuntimeEvent } from "@openpond/contracts/runtime";
import type { createProjectMemberships } from "../workspace/project-memberships.js";
import { projectChatResourceLink } from "../workspace/project-chat-overview.js";
import { event } from "../utils.js";
import type { ModelToolDefinition } from "./model-tool-registry.js";

export const PROJECT_WORKSPACE_TOOL_INSTRUCTIONS = "Start a read-only Project status review with one openpond_workspace_resources call using kind=overview. Pass the requested dataset size as datasetTaskCount to match the attached Dataset by exact ID and check its hosted draft and prior release. Set includeTrainingSupport for questions about supported training methods. Use search to prioritize a named model while retaining other recent evidence. When the returned records answer the question, reply directly. An eligibility or status question does not require a quote, logs, full task files, CLI help, or source inspection. Use a targeted read for any remaining evidence that could change the answer. Distinguish draft, publication and execution readiness. Use exact Markdown links inline. To open an exact resource in its card, use its kind, ID and open=true. Model lookup sorts by verified creation time. Reads start no work.";

const kinds = [...ProjectWorkspaceReferenceSchema.shape.kind.options, "overview"] as const;

const argsSchema = z.object({
  kind: z.enum(kinds),
  search: z.string().trim().max(240).optional(),
  id: z.string().trim().max(500).optional(),
  open: z.boolean().optional(),
  datasetTaskCount: z.number().int().nonnegative().max(1_000_000).optional(),
  includeTrainingSupport: z.boolean().optional(),
}).strict();

export function createProjectWorkspaceTool(
  lookup: ReturnType<typeof createProjectMemberships>["chatWorkspaceResources"],
  appendEvent: (event: RuntimeEvent) => Promise<unknown>,
): ModelToolDefinition {
  return {
    name: "openpond_workspace_resources",
    description: "Read a Project overview of recent runs, dataset drafts and releases, and models. Also finds exact resources and links them as clickable badges. Reads metadata only.",
    parameters: { type: "object", additionalProperties: false, required: ["kind"], properties: {
      kind: { type: "string", enum: kinds },
      search: { type: "string", description: "Optional name or ID substring. For overview, prioritize matching models." },
      id: { type: "string", description: "Exact ID from a lookup result. Required when opening." },
      open: { type: "boolean", description: "Reveal the exact resource in the workspace when the user asks to see it." },
      datasetTaskCount: { type: "integer", minimum: 0, maximum: 1000000, description: "For overview, find the attached Dataset with this known task count and check its exact hosted ID and publication." },
      includeTrainingSupport: { type: "boolean", description: "For overview, include advertised hosted SFT and LoRA support without quoting or starting compute." },
    } },
    enabled: ({ session }) => !session.systemKind && !session.subagentRunId && Boolean(readSessionProjectOrigin(session)),
    execute: async ({ session, turnId, callId, args, signal }) => {
      if (session.systemKind || session.subagentRunId) throw new Error("Workspace navigation belongs to the visible Project chat.");
      const { kind, search, id, open, datasetTaskCount, includeTrainingSupport } = argsSchema.parse(args);
      if (open && !id) throw new Error("Look up the exact resource ID before opening it.");
      if (kind === "overview" && (id || open)) throw new Error("Use a resource kind to open an exact item.");
      const all = await lookup(session, kind, signal, { search, datasetTaskCount, includeTrainingSupport });
      if (!Array.isArray(all)) {
        return { toolCallId: callId, name: "openpond_workspace_resources", ok: true, contentText: JSON.stringify(all.overview) };
      }
      const words = search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      const matches = all.filter(row => id ? row.ref.id === id : words.every(word => `${row.name} ${row.ref.id}`.toLowerCase().includes(word)));
      const selection = open && matches.length === 1 ? matches[0] : null;
      if (open && !selection) throw new Error("The resource could not be resolved uniquely in this Project.");
      if (selection) await appendEvent(event({ sessionId: session.id, turnId, name: "workspace_action_result",
        source: "server", action: "open_project_resource", data: selection.ref }));
      const items = matches.slice(0, 12).map(({ ref, name, ...metadata }) => ({ name, ...metadata, id: ref.id, revision: ref.revision,
        location: ref.location, markdown: projectChatResourceLink(name, ref) }));
      return { toolCallId: callId, name: "openpond_workspace_resources", ok: true,
        contentText: JSON.stringify({ project: readSessionProjectOrigin(session)?.projectKey, count: matches.length, items, openRequested: Boolean(selection) }) };
    },
  };
}
