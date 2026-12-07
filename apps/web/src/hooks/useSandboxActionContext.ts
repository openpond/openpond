import { useEffect, useMemo, useState } from "react";
import type {
  CloudProject,
  LocalProject,
  OpenPondActionCatalogEntry,
  OpenPondProfileState,
} from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { actionCatalogForProject } from "../lib/sandbox-action-catalog";
import { openPondActionProjectTarget } from "../lib/openpond-action-project";
import {
  buildOpenPondAgentSlashCommand,
  buildOpenPondProfileActionCatalog,
} from "../lib/openpond-action-run";
import {
  preloadSandboxAgents,
  readSandboxAgentsFromMemory,
} from "../lib/sandbox-agent-memory";
import {
  preloadSandboxProjects,
  readSandboxProjectsFromMemory,
} from "../lib/sandbox-project-memory";
import type { SandboxAgent, SandboxProject } from "../lib/sandbox-types";

function uniqueActiveAgents(agents: SandboxAgent[]): SandboxAgent[] {
  const byId = new Map<string, SandboxAgent>();
  for (const agent of agents) {
    if (agent.archivedAt || agent.status !== "active") continue;
    byId.set(agent.id, agent);
  }
  return [...byId.values()].sort((left, right) => left.name.localeCompare(right.name));
}

export function useSandboxActionContext({
  cloudProjectById,
  cloudProjects,
  connection,
  defaultTeamId,
  accountScopeKey,
  localProjects,
  profile,
  selectedCloudProject,
  selectedProject,
  reportError,
}: {
  cloudProjectById: Map<string, CloudProject>;
  cloudProjects: CloudProject[];
  connection: ClientConnection | null;
  defaultTeamId: string | null;
  accountScopeKey?: string | null;
  localProjects: LocalProject[];
  profile: OpenPondProfileState | null | undefined;
  selectedCloudProject: CloudProject | null;
  selectedProject: LocalProject | null;
  reportError?: (message: string) => void;
}) {
  const [selectedSandboxProject, setSelectedSandboxProject] = useState<SandboxProject | null>(null);
  const [selectedLocalProjectActionCatalog, setSelectedLocalProjectActionCatalog] = useState<
    OpenPondActionCatalogEntry[]
  >([]);
  const [slashAgents, setSlashAgents] = useState<SandboxAgent[]>([]);
  const slashAgentTeamIds = useMemo(() => {
    const ids = new Set<string>();
    if (defaultTeamId) ids.add(defaultTeamId);
    for (const project of cloudProjects) ids.add(project.teamId);
    for (const project of localProjects) {
      const linkedProject = cloudProjects.find(
        (candidate) =>
          candidate.id === project.linkedSandboxProject?.projectId &&
          candidate.teamId === project.linkedSandboxProject?.teamId,
      );
      if (linkedProject?.teamId) ids.add(linkedProject.teamId);
    }
    return [...ids].sort((a, b) => Number(b === defaultTeamId) - Number(a === defaultTeamId) || a.localeCompare(b));
  }, [cloudProjects, defaultTeamId, localProjects]);
  const slashAgentTeamIdKey = slashAgentTeamIds.join("\0");
  const selectedActionProjectTarget = useMemo(
    () => openPondActionProjectTarget({ cloudProjects, selectedCloudProject, selectedProject }),
    [cloudProjects, selectedCloudProject, selectedProject],
  );

  useEffect(() => {
    if (!connection || slashAgentTeamIds.length === 0) {
      setSlashAgents([]);
      return undefined;
    }

    let cancelled = false;
    const publish = () => setSlashAgents(uniqueActiveAgents(slashAgentTeamIds.flatMap(
      teamId => readSandboxAgentsFromMemory(teamId, accountScopeKey) ?? [],
    )));
    publish();

    // Show the current workspace first. Other workspaces can fill the slash
    // menu progressively without occupying all of the local HTTP connections.
    async function loadAgents(client: ClientConnection) {
      for (const teamId of slashAgentTeamIds) {
        if (cancelled) return;
        if (readSandboxAgentsFromMemory(teamId, accountScopeKey)) continue;
        try {
          await preloadSandboxAgents({
            teamId,
            accountKey: accountScopeKey,
            fetchAgents: async nextTeamId => (await api.listSandboxAgents(client, {
              teamId: nextTeamId,
              priority: nextTeamId === defaultTeamId ? "auto" : "low",
            })).agents,
          });
          if (!cancelled) publish();
        } catch {
          // A workspace without access must not hide other available commands.
        }
      }
    }
    void loadAgents(connection);

    return () => {
      cancelled = true;
    };
  }, [accountScopeKey, connection, defaultTeamId, slashAgentTeamIdKey]);

  useEffect(() => {
    if (!connection || !selectedActionProjectTarget) {
      setSelectedSandboxProject(null);
      return undefined;
    }

    const cachedProjects = readSandboxProjectsFromMemory(selectedActionProjectTarget.teamId, accountScopeKey);
    if (cachedProjects) {
      setSelectedSandboxProject(
        cachedProjects.find((project) => project.id === selectedActionProjectTarget.id) ?? null,
      );
    }

    let cancelled = false;
    void preloadSandboxProjects({
      teamId: selectedActionProjectTarget.teamId,
      accountKey: accountScopeKey,
      fetchProjects: async (teamId) => {
        const payload = await api.listSandboxProjects(connection, { teamId });
        return payload.projects;
      },
    })
      .then((projects) => {
        if (cancelled) return;
        setSelectedSandboxProject(
          projects.find((project) => project.id === selectedActionProjectTarget.id) ?? null,
        );
      })
      .catch(() => {
        if (!cancelled) setSelectedSandboxProject(null);
      });

    return () => {
      cancelled = true;
    };
  }, [accountScopeKey, connection, selectedActionProjectTarget?.id, selectedActionProjectTarget?.teamId]);

  useEffect(() => {
    if (!connection || !selectedProject) {
      setSelectedLocalProjectActionCatalog([]);
      return undefined;
    }
    let cancelled = false;
    void api.localProjectActions(connection, selectedProject.id)
      .then((payload) => {
        if (!cancelled) setSelectedLocalProjectActionCatalog(payload.actions);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSelectedLocalProjectActionCatalog([]);
          reportError?.(
            `Could not load Project Actions for ${selectedProject.name}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [connection, reportError, selectedProject?.id, selectedProject?.name, selectedProject?.updatedAt]);
  const selectedProjectActionCatalog = useMemo(() => {
    const byId = new Map<string, OpenPondActionCatalogEntry>();
    for (const action of actionCatalogForProject(selectedSandboxProject)) byId.set(action.id, action);
    for (const action of selectedLocalProjectActionCatalog) byId.set(action.id, action);
    return [...byId.values()];
  }, [selectedLocalProjectActionCatalog, selectedSandboxProject]);
  const profileActionCatalog = useMemo(
    () => buildOpenPondProfileActionCatalog(profile),
    [profile],
  );
  const selectedActionCatalog = useMemo(
    () => [
      ...slashAgents.map((agent) =>
        buildOpenPondAgentSlashCommand(agent, cloudProjectById.get(agent.projectId)?.name ?? null),
      ),
      ...profileActionCatalog,
      ...selectedProjectActionCatalog,
    ],
    [cloudProjectById, profileActionCatalog, selectedProjectActionCatalog, slashAgents],
  );
  const openPondActionCatalog = useMemo(
    () => [...profileActionCatalog, ...selectedProjectActionCatalog],
    [profileActionCatalog, selectedProjectActionCatalog],
  );

  return {
    openPondActionCatalog,
    selectedActionCatalog,
    selectedProjectActionCatalog,
  };
}
