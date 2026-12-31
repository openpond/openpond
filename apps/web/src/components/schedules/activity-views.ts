import type { OpenPondActionCatalogEntry, OpenPondProfileState } from "@openpond/contracts";
import { actionCatalogForProject } from "../../lib/sandbox-action-catalog";
import type { SandboxProject } from "../../lib/sandbox-types";
import { api, type ClientConnection } from "../../api";
import { apiFetch } from "../../api/api-client";
import type { ActivityRow } from "./activity-records";

export const activityViews = [
  { value: "all", label: "All activity" },
  { value: "scheduled", label: "Automations" },
  { value: "actions", label: "Actions" },
  { value: "agents", label: "Agents" },
  { value: "models", label: "Models" },
] as const;
export type ActivityView = typeof activityViews[number]["value"];

export function activitySelection(resume: Record<string, string>) {
  const saved = resume["agents.section"];
  const filter = resume["agents.filter"];
  // Earlier layouts persisted All activity as "running" with a separate Models filter.
  const view = activityViews.find(item => item.value === saved)?.value ??
    (filter === "models" ? "models" : "all");
  const filters = [
    { value: "all", label: view === "actions" ? "All actions" : "All states" },
    ...(view === "all" || view === "actions" || view === "agents" ? [
      { value: "catalog", label: "Definitions" }, { value: "runs", label: "Runs" },
    ] : []),
    { value: "running", label: "Running" }, { value: "failed", label: "Failed" },
    ...(view === "all" || view === "scheduled" ? [{ value: "upcoming", label: "Upcoming" }] : []),
    ...(view === "scheduled" ? [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }] : []),
    ...(view === "actions" ? [{ value: "mcp", label: "MCP enabled" }] : []),
  ];
  return { view, filters, filter: filters.find(option => option.value === filter)?.value ?? "all" };
}

export type CatalogEntry =
  | { source: "action"; action: OpenPondActionCatalogEntry; owner: string; runtime: string; profileAgentId?: string; revision?: string | null }
  | { source: "agentDefinition"; agentId: string; profileAgentId?: string; path?: string; actions?: string[] };

export function mcpStatus(action: OpenPondActionCatalogEntry) {
  return action.mcp?.enabled === true ? "Enabled" : action.mcp?.enabled === false ? "Disabled" : "Unknown";
}

export function actionName(row: ActivityRow) {
  if (row.source === "local") return row.run.targetAction;
  if (row.source === "profile" && row.run.selectedEntrypoint?.scope === "action") return row.run.selectedEntrypoint.name;
  return undefined;
}

export function activityForView(rows: ActivityRow[], view: ActivityView) {
  if (view === "models") return rows.filter(row => row.source === "inference");
  if (view === "agents") return rows.filter(row =>
    ["worker", "project", "coordinator", "profile", "local", "agentDefinition"].includes(row.source));
  if (view === "actions") return rows.filter(row => row.source === "action" || actionName(row));
  return rows;
}

type PublishedActions = { releaseId: string; sourceCommitSha: string; registry: { actions: OpenPondActionCatalogEntry[] } };
type ActionProject = { project: SandboxProject; catalog: PublishedActions | null };

export async function readActionProjects(connection: ClientConnection, teamId: string, signal: AbortSignal) {
  const { projects } = await api.listSandboxProjects(connection, { teamId });
  const visible = projects.filter(project => project.teamId === teamId && project.status === "active");
  const items: ActionProject[] = [];
  let error: unknown;
  // A Project Action release is a separate catalog from the sandbox agent manifest.
  for (let i = 0; i < visible.length; i += 3) {
    signal.throwIfAborted();
    const batch = await Promise.all(visible.slice(i, i + 3).map(async project => {
      const path = "/v1/sandbox-projects/" + encodeURIComponent(project.id) + "/action-catalog?" + new URLSearchParams({ teamId });
      try {
        const { catalog } = await apiFetch<{ catalog: PublishedActions | null }>(connection, path, { signal });
        if (catalog && !Array.isArray(catalog.registry?.actions)) throw new Error("Invalid Project Action catalog.");
        return { project, catalog };
      } catch (cause) {
        signal.throwIfAborted();
        error ??= cause;
        return { project, catalog: null };
      }
    }));
    items.push(...batch);
  }
  return { items, error };
}

export function actionDefinitions(input: {
  profile?: OpenPondProfileState | null;
  projects: ActionProject[];
  local: OpenPondActionCatalogEntry[];
}) {
  const rows: ActivityRow[] = [];
  function add(action: OpenPondActionCatalogEntry, scope: string, owner: string, target: string, revision?: string | null) {
    if (action.visibility === "internal" || action.visibility === "debug") return;
    const implementation = action.implementation;
    const runtime = typeof implementation?.runtime === "string" ? implementation.runtime :
      implementation?.type === "openpond-project-action" ? "Node.js" :
      typeof implementation?.type === "string" ? implementation.type : "Unknown";
    rows.push({ source: "action", key: "action:" + JSON.stringify([scope, action.agentId, action.id]),
      name: action.label || action.name || action.id, target, when: null, status: "registered",
      action, owner, revision, runtime, profileAgentId: scope.startsWith("profile:") ? action.agentId ?? undefined : undefined });
  }
  const profile = input.profile;
  if (profile) {
    for (const agent of profile.agents) {
      const actions = profile.actionCatalog.filter(item => item.agentId === agent.id &&
        item.visibility !== "internal" && item.visibility !== "debug");
      rows.push({ source: "agentDefinition", key: "agent-definition:" + JSON.stringify([profile.activeProfile, agent.id]),
        name: agent.name, target: "This computer", status: agent.enabled ? "enabled" : "disabled", when: null,
        path: agent.path, agentId: agent.id, profileAgentId: agent.enabled ? agent.id : undefined, actions: actions.map(action => action.id) });
    }
    for (const action of profile.actionCatalog) {
      const agent = profile.agents.find(item => item.id === action.agentId);
      if (action.agentId && !agent?.enabled) continue;
      add(action, "profile:" + profile.activeProfile, agent?.name ?? profile.activeProfile ?? "Profile",
        "This computer", profile.git?.dirty ? "Local changes" : profile.git?.head);
    }
  }
  for (const { project, catalog } of input.projects) {
    for (const action of catalog?.registry.actions ?? []) {
      add(action, "release:" + project.id, project.name, "Cloud", catalog?.sourceCommitSha);
    }
    for (const action of actionCatalogForProject(project)) {
      add(action, "cloud:" + project.id, project.name, "Cloud", project.sandboxManifestHash);
    }
  }
  for (const action of input.local) {
    add(action, "local:" + action.implementation?.projectId, action.sourcePath ?? "Local project", "This computer");
  }
  return rows;
}
