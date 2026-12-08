import { useEffect, useRef, useState } from "react";
import { ProjectWorkspaceReferenceSchema, type ProjectWorkspaceReference, type Session } from "@openpond/contracts";
import { readSessionProjectOrigin } from "@openpond/contracts/requests";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { OPEN_PROJECT_WORKSPACE_REFERENCE } from "./ProjectWorkspaceReference";
import { benchmarkResultsLocation, modelsLocation, type ModelsRoute } from "./models-route";
import { navigateModelsRoute } from "./lab-primary-tab-state";
import type { MainPaneProps } from "../app-shell/main-pane-types";
import type { useTraining } from "../../hooks/useTraining";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";

export function useOpenProjectWorkspaceReference(pane: MainPaneProps, sessionId: string | null, session: Session | null, training: ReturnType<typeof useTraining>) {
  const dock = useWorkspaceDock();
  const memberships = useProjectMemberships();
  const project = useProjectLearningScope();
  const [selection, select] = useState<{ owner: string; reference: ProjectWorkspaceReference; route: ModelsRoute } | null>(null);
  const [modelScope, setModelScope] = useState<{ owner: string; reference: ProjectWorkspaceReference; modelId: string; request: number } | null>(null);
  const modelRequest = useRef(0);
  const scopeKey = JSON.stringify([memberships.owner, project.projectKey]);
  const active = useRef(scopeKey);
  active.current = scopeKey;
  const open = useRef<(value: unknown, fromTool?: boolean) => void>(() => {});
  open.current = (value, fromTool) => { void openReference(value, fromTool).catch(error => pane.showToast(error instanceof Error ? error.message : "Could not open the resource.", "error")); };

  async function openReference(value: unknown, fromTool = false) {
    const parsed = ProjectWorkspaceReferenceSchema.safeParse(value);
    if (!parsed.success) return;
    const reference = parsed.data;
    const { kind, location, id, revision, contentHash, sourceId, projectKey } = reference;
    if (projectKey !== project.projectKey || memberships.authorityLost || memberships.inventoryBlock) {
      pane.showToast("Select this resource’s Project to open it.", "info");
      return;
    }
    const projectId = projectKey.startsWith("training:") ? projectKey.slice(9) : undefined;
    async function selectRoute(route: ModelsRoute) {
      if (await navigateModelsRoute(route) && active.current === scopeKey) {
        select({ owner: memberships.owner, reference, route });
        return true;
      }
      return false;
    }
    if ((location === "folder" && (kind === "dataset" || kind === "grader")) ||
      (location === "retained" && (kind === "run" || kind === "benchmark"))) {
      const page = kind === "dataset" ? "datasets" : kind === "grader" ? "graders" : kind === "benchmark" ? "experiments" : "evaluations";
      if (!await selectRoute(modelsLocation(page, null, { area: "console", projectId }))) return;
      dock.reveal(kind === "dataset" ? "datasets" : kind === "grader" ? "graders" : kind === "benchmark" ? "benchmarks" : "results");
      return;
    }
    if (location !== "local" && location !== "hosted") return;
    if (!(kind === "run" ? project.allowsTrainingRun(id) : project.allows(kind, location, id, revision, contentHash))) {
      pane.showToast("This resource is unavailable in the active Project.", "info");
      return;
    }
    const route = { area: "console" as const, projectId, executionLocation: location };
    if (kind === "model") {
      let modelId = location === "local" ? id : memberships.scopedModelProjects.find(model => model.hostedProjectId === id)?.id;
      if (!modelId && pane.resourceWorkspaceId && pane.bootstrap?.account?.apiBaseUrl) {
        const opened = await training.actions.openHostedModelProject(id, pane.resourceWorkspaceId, pane.bootstrap.account.apiBaseUrl, { silent: true });
        if (active.current !== scopeKey) return;
        modelId = opened?.project.id;
      }
      if (!modelId) { pane.showToast("This model could not be opened in the active Project.", "info"); return; }
      if (fromTool) {
        if (!await navigateModelsRoute(modelsLocation("models", null, { projectId })) || active.current !== scopeKey) return;
        select(null);
        setModelScope({ owner: memberships.owner, reference, modelId, request: ++modelRequest.current });
        dock.revealTogether(["models", "datasets", "graders", "results"]);
      } else if (await selectRoute(modelsLocation("models", modelId, { projectId }))) {
        dock.revealTogether(["models", "datasets", "graders", "results"]);
      }
    } else if (kind === "dataset") {
      await selectRoute(modelsLocation("datasets", null, { ...route, resourceId: id, detailTab: "tasks",
        ...(contentHash && revision ? { revision, contentHash, ...(location === "hosted" ? { datasetKind: "release" as const } : {}) } : {}) }));
    } else if (kind === "grader") {
      await selectRoute(modelsLocation("graders", null, { ...route, resourceId: id, detailTab: "overview",
        ...(contentHash && revision ? { revision, contentHash, sourceId } : {}) }));
    } else if (kind === "benchmark") {
      if (sourceId) await selectRoute(benchmarkResultsLocation(modelsLocation("experiments", null, route), id, location));
      else if (await selectRoute(modelsLocation("experiments", null, { ...route, resourceId: id, detailTab: "overview" }))) {
        dock.revealTogether(["benchmarks", "datasets", "graders", "results"]);
      }
    } else if (location === "hosted") {
      const deviceProject = project.deviceTrainingRunProject(id);
      await selectRoute(modelsLocation("runs", null, { area: "console", projectId: deviceProject ?? projectId, resourceId: `hosted-run:${id}` }));
    }
  }

  useEffect(() => {
    const onOpen = (event: Event) => open.current((event as CustomEvent).detail);
    window.addEventListener(OPEN_PROJECT_WORKSPACE_REFERENCE, onOpen);
    return () => window.removeEventListener(OPEN_PROJECT_WORKSPACE_REFERENCE, onOpen);
  }, []);
  useEffect(() => {
    if (!sessionId) return;
    return pane.runtimeEventStore.subscribeLive(events => {
      for (const event of events) if (event.sessionId === sessionId && event.source === "server" &&
        event.name === "workspace_action_result" && event.action === "open_project_resource") open.current(event.data, true);
    });
  }, [pane.runtimeEventStore, sessionId]);

  const origin = readSessionProjectOrigin(session);
  const chatTarget = project.projectKey && !memberships.authorityLost && !memberships.inventoryBlock &&
    (!pane.selectedSessionId || (sessionId && !session?.metadata?.nativeReadOnlyReason && (pane.projectTarget.projectScopeKey === project.projectKey ||
      origin?.projectKey === project.projectKey ||
      project.ownsProject("local", session?.localProjectId) || project.ownsProject("hosted", session?.cloudProjectId))))
    ? { projectKey: project.projectKey, sessionId, reveal: () => dock.reveal("chat") } : null;
  return { chatTarget, clearSelection: () => select(null),
    selection: selection?.owner === memberships.owner && selection.reference.projectKey === project.projectKey ? selection : null,
    modelScope: modelScope?.owner === memberships.owner && modelScope.reference.projectKey === project.projectKey ? modelScope : null };
}
