import type { AutomationActionPin } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import type { AutomationOwner, ClientConnection } from "../../api";
import { apiFetch } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";

export type AgentContext = { connection: ClientConnection; owner: AutomationOwner };
export type Role = {
  id: string; name: string; version: number; category: string; starter: boolean;
  actionIds?: string[]; suggestedProviders?: string[];
  example: string; actions: string[]; instructions: string;
};
export type AgentInvitation = {
  id: string; name: string; version: number; ownerUserId: string;
  templateId?: string; templateAction?: string; actions: string[];
};
export type ConnectedRead = { protocol: "mcp" | "integration"; connectionId: string; capability: string; arguments: string };
export type AgentRead = ConnectedRead & {
  id: string; revision: string; actionIds: string[]; unattended: boolean;
  account?: string; summary?: string; unavailable?: boolean;
};
export type AgentFilePin = { id: string; version: string; name: string; unavailable?: boolean };
export type WorkAgent = AgentInvitation & {
  setup?: { readVersion?: number; reads?: AgentRead[]; files: AgentFilePin[]; actions: AutomationActionPin[]; tool?: ConnectedRead; github?: { projectId: string; pull: number } };
  inbox?: { profileAgentId: string; conversationId: string; unread: number };
  actionCatalog?: {id: string; label: string; readDigest?: string; description?: string}[];
  modelLimitLabel?: string; maxModelMicroUsd?: number;
  textOnly?: boolean; canChat?: boolean; agentEnabled?: boolean; definitionId: string; prompt: string; sharedDefinitionId?: string;
  modelId: string; runTarget: string; supportsTaskRule: boolean;
  access: string; canRunNow: boolean; isAgent: boolean;
  latest?: { runId: string; conversationId: string; createdAt: string; status: string; resultPreview?: string };
  schedules: Array<{ id: string; enabled: boolean; timeZone: string; nextRunAt?: string;
    definitionVersion?: number; approvedSources?:string[]; reviewAccess?:boolean; actionId?: string }>;
};
export type Directory = {
  authoringOnly?: boolean;
  canCreateAgent?: boolean;
  textOnly?: boolean;
  agentContactSharing?: boolean;
  readVersion?: number;
  defaultModelLimit?: { modelLimitLabel: string; maxModelMicroUsd: number };
  teamId: string; canRun: boolean; tasks: WorkAgent[]; sharedAgents: AgentInvitation[];
  templates: Role[]; hiddenRoles: string[];
};

// Older servers only mark individual agents, leaving the first save without a row.
export function textOnlyDirectory(directory: Directory) {
  if (directory.textOnly !== undefined) return directory.textOnly;
  return directory.tasks.some(task => task.textOnly) ||
    (!!directory.authoringOnly && !directory.tasks.length && !directory.templates.length);
}

export function agentRequest<T>({ connection, owner }: AgentContext, path: string, body?: object,
  requestId: string = crypto.randomUUID(), signal?: AbortSignal) {
  const query = new URLSearchParams({ teamId: owner.teamId, actorId: owner.actorId });
  if (body) query.set("requestId", requestId);
  const route = path.startsWith("agent-chat/") || path.startsWith("work-inputs") || path.startsWith("saved-work/") ? path : "workflows/" + path;
  return apiFetch<T>(connection, "/v1/" + route + "?" + query,
    { signal, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }).catch((error: unknown) => {
      if (error instanceof Error && error.message.startsWith("agent_read_"))
        throw new Error("Review Connections. A source, its permissions or the approved action changed.");
      if (error instanceof Error && error.message === "task_files_unavailable")
        throw new Error("A selected file changed or is unavailable. Remove it or choose it again from My files.");
      if (error instanceof Error && error.message === "saved_work_draft_conflict")
        throw new Error("The saved version or draft changed. Reopen it and review the latest instructions before saving.");
      throw error;
    });
}

export function useAgentDirectory(context: AgentContext | null, active: boolean) {
  const query = useQuery({
    queryKey: ["work-agents", connectionQueryScope(context?.connection ?? null), context?.owner],
    enabled: !!context && active, retry: false, gcTime: 0, refetchInterval: active ? 20000 : false,
    queryFn: async ({ signal }) => {
      const page = await agentRequest<Directory>(context!, "activity", undefined, undefined, signal);
      if (page.teamId !== context!.owner.teamId) throw new Error("The agent workspace changed.");
      const bound = new Set(page.tasks.map(task => task.sharedDefinitionId));
      return {
        ...page, executionChoices: page.tasks, tasks: page.tasks.filter(task => task.isAgent),
        sharedAgents: (page.sharedAgents ?? []).filter(agent => !bound.has(agent.id)),
      };
    },
  });
  useErrorToast(query.error, { enabled: active, prefix: "Work agents" });
  return query;
}
