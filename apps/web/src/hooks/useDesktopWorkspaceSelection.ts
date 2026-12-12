import type { ClientConnection } from "../api";
import type { DesktopTrainingProject, DesktopTrainingProjectFolder, TrainingNavigationResponse } from "@openpond/contracts";
import { useModelWorkspaceInputs } from "./useModelWorkspaceInputs";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { clientChoiceStorage, subscribeClientChoices } from "../lib/client-choice-storage";
import type { RelatedWorkspaceView, VerifiedBenchmarkInputs, WorkspaceInspection } from "../components/labs/workspace/workspace-relations";
import type { SidebarProjectItem } from "../lib/app-models";
import { modelsLocation, modelsPath, type ModelsPage, type ModelsRoute } from "../components/labs/models-route";

type Focus =
  | { kind: "project"; key: string | null }
  | { kind: "model"; route: ModelsRoute; projectKey: string | null }
  | ({ kind: "benchmark"; projectKey: string | null } & VerifiedBenchmarkInputs);

type WindowSelection = {
  owner: string;
  focus?: Focus | null;
  fixed: Partial<Record<ModelsPage, ModelsRoute>>;
  inspection?: WorkspaceInspection;
  dismissedInspection?: string;
  verifiedBenchmark?: { receipt: string; inputs: VerifiedBenchmarkInputs };
};

const DEFAULT_CHAT_PROJECT = "openpond:default-chat-project";

export function useDefaultChatProject() {
  const key = useSyncExternalStore(subscribeClientChoices, () => clientChoiceStorage.getItem(DEFAULT_CHAT_PROJECT), () => null);
  return key === "null" ? null : key;
}

export function setDefaultChatProject(key: string | null) {
  clientChoiceStorage.setItem(DEFAULT_CHAT_PROJECT, JSON.stringify(key));
}

export function attachedChatProjects(projectKey: string | null, projects: readonly SidebarProjectItem[], folders: readonly DesktopTrainingProjectFolder[]) {
  const localKeys = new Set(folders.filter(folder => folder.projectKey === projectKey).map(folder => folder.localProjectKey));
  return projects.filter(project => project.kind === "local" && localKeys.has(project.id));
}

export function chatWorkspaceProject(projectKey: string | null, projects: readonly SidebarProjectItem[], folders: readonly DesktopTrainingProjectFolder[], current: string | null, preferred: string | null) {
  if (!projectKey?.startsWith("training:")) return projectKey;
  const attached = attachedChatProjects(projectKey, projects, folders);
  return attached.find(project => project.id === current)?.id ?? attached.find(project => project.id === preferred)?.id ??
    (attached.length === 1 ? attached[0]!.id : null);
}

function inspectionKey(route: ModelsRoute | null) {
  if (!route?.resourceId) return null;
  return modelsPath({ ...route, detailTab: null, query: "", after: null, caseKey: null });
}

function restoredSelection(owner: string, storageKey: string): WindowSelection {
  let key: string | null = null;
  try { key = sessionStorage.getItem(storageKey) ?? localStorage.getItem(storageKey); } catch { /* Optional navigation memory. */ }
  return { owner, focus: key ? { kind: "project", key: key === "home" ? null : key } : undefined, fixed: {} };
}

export function useDesktopWorkspaceSelection({ owner, storageKey, retainedFocus, chatProjectKey, projects, hostedProjects,
  currentRoute, chatLinks, connection, models, teamId, actorId }: {
  owner: string;
  storageKey: string;
  retainedFocus: { projectKey: string | null } | null | undefined;
  chatProjectKey: string | null;
  projects: readonly SidebarProjectItem[];
  hostedProjects: readonly DesktopTrainingProject[];
  currentRoute: ModelsRoute | null;
  chatLinks: RelatedWorkspaceView[];
  connection: ClientConnection | null;
  models: TrainingNavigationResponse["projects"];
  teamId?: string | null;
  actorId?: string | null;
}) {
  const [stored, setStored] = useState(() => restoredSelection(owner, storageKey));
  const owned = stored.owner === owner ? stored : restoredSelection(owner, storageKey);
  const current: WindowSelection = owned.focus === undefined && retainedFocus !== undefined
    ? { ...owned, focus: retainedFocus ? { kind: "project", key: retainedFocus.projectKey } : null }
    : owned;
  if (current !== stored) setStored(current);
  const restoringFocus = current.focus === undefined && currentRoute?.projectId === undefined;
  const rememberedKey = current.focus?.kind === "project" ? current.focus.key
    : current.focus ? current.focus.projectKey : chatProjectKey;
  const routeProjectKey = currentRoute?.projectId ? `training:${currentRoute.projectId}` : null;
  const routeOverridesSelection = currentRoute?.projectId !== undefined && routeProjectKey !== rememberedKey;
  const requestedKey = restoringFocus || currentRoute?.projectId === null ? null : routeProjectKey ?? rememberedKey;
  const project = projects.find(item => item.id === requestedKey);
  const hostedProject = hostedProjects.find(item => !item.archived && `training:${item.id}` === requestedKey);
  const hostedKey = requestedKey?.startsWith("training:") ? requestedKey : null;
  const projectKey = project?.id ?? (hostedProject ? hostedKey : null);
  // Resolve the remembered ID against the active workspace before using it.
  // A chat's implicit project remains free to change when the user opens another chat.
  const explicitKey = current.focus ? rememberedKey ?? "home" : null;
  useEffect(() => {
    try {
      if (explicitKey) {
        sessionStorage.setItem(storageKey, explicitKey);
        if (projectKey === explicitKey || explicitKey === "home") localStorage.setItem(storageKey, explicitKey);
      }
      else sessionStorage.removeItem(storageKey);
    } catch { /* The in-memory selection still works. */ }
  }, [storageKey, explicitKey, projectKey]);
  const receipt = currentRoute ? modelsPath(currentRoute) : null;
  const reportKey = inspectionKey(currentRoute);
  const activeReport = useRef({ owner, receipt });
  activeReport.current = { owner, receipt };
  const benchmarkInputs = current.verifiedBenchmark?.receipt === receipt ? current.verifiedBenchmark.inputs : null;
  const focusable = currentRoute?.page === "models" && currentRoute.modelId ? "model"
    : currentRoute?.page === "experiments" && currentRoute.resourceId && !currentRoute.executionKind && benchmarkInputs
      ? "benchmark" : null;
  const fixedRoute = currentRoute && current.fixed[currentRoute.page];
  const fixedCurrent = Boolean(fixedRoute && currentRoute && modelsPath(fixedRoute) === receipt);
  const hasRecord = Boolean(currentRoute?.resourceId || currentRoute?.modelId);
  useEffect(() => {
    if (stored.owner === owner && stored.dismissedInspection && stored.dismissedInspection !== reportKey) {
      setStored(previous => previous.owner === owner ? { ...previous, dismissedInspection: undefined } : previous);
    }
  }, [owner, reportKey, stored.owner, stored.dismissedInspection]);
  const focusModelId = current.focus?.kind === "model" ? current.focus.route.modelId : null;
  const focusModel = models.find(model => model.id === focusModelId);
  const modelLinks = useModelWorkspaceInputs({ connection, owner,
    target: focusModel?.hostedProjectId && focusModel.teamId === teamId && focusModel.teamId && focusModel.apiOrigin
      ? { kind: "model", id: focusModel.hostedProjectId, location: "cloud", teamId: focusModel.teamId, apiOrigin: focusModel.apiOrigin }
      : focusModel && !focusModel.hostedProjectId ? { kind: "model", id: focusModel.id, location: "local" } : null,
    teamId, actorId,
  });
  const focusLinks = current.focus?.kind === "benchmark" ? current.focus.links : current.focus ? modelLinks : chatLinks;
  const followedLinks = current.inspection?.links ?? focusLinks;
  const relatedLinks = followedLinks.filter(link =>
    link.route.page !== "graders" || currentRoute?.page !== "datasets" || !currentRoute.resourceId ||
      (currentRoute.resourceId === link.dataset?.id && currentRoute.revision === link.dataset.revision &&
        currentRoute.contentHash === link.dataset.contentHash && currentRoute.executionLocation === link.dataset.location));
  return {
    focus: current.focus ?? null,
    focusLabel: current.focus?.kind === "benchmark" ? current.focus.label : focusModel?.name,
    inspection: current.inspection,
    relatedLinks,
    reportInspection(inspection: WorkspaceInspection) {
      if (!receipt || modelsPath(inspection.route) !== receipt ||
        activeReport.current.owner !== owner || activeReport.current.receipt !== receipt) return;
      setStored(previous => {
        if (previous.owner !== owner || activeReport.current.receipt !== receipt) return previous;
        const verifiedBenchmark = inspection.benchmark ? { receipt, inputs: inspection.benchmark } : undefined;
        const inspectionUnchanged = previous.inspection?.source === inspection.source &&
          modelsPath(previous.inspection.route) === receipt &&
          JSON.stringify(previous.inspection.links) === JSON.stringify(inspection.links);
        const benchmarkUnchanged = JSON.stringify(previous.verifiedBenchmark) === JSON.stringify(verifiedBenchmark);
        const activeBenchmark = previous.focus?.kind === "benchmark" && inspection.benchmark &&
          modelsPath(previous.focus.route) === modelsPath(inspection.benchmark.route)
          ? { ...previous.focus, ...inspection.benchmark }
          : previous.focus;
        const focus = JSON.stringify(previous.focus) === JSON.stringify(activeBenchmark) ? previous.focus : activeBenchmark;
        if (previous.dismissedInspection === reportKey) {
          return benchmarkUnchanged && focus === previous.focus ? previous : { ...previous, focus, verifiedBenchmark };
        }
        return inspectionUnchanged && benchmarkUnchanged && focus === previous.focus
          ? previous : { ...previous, focus, inspection, verifiedBenchmark };
      });
    },
    clearInspection() {
      if (current.inspection) {
        setStored({ ...current, inspection: undefined, dismissedInspection: reportKey ?? undefined });
      }
    },
    project,
    hostedProject,
    restoringFocus,
    pendingProjectKey: !projectKey ? requestedKey : null,
    pendingHostedKey: !hostedProject ? hostedKey : null,
    projectKey,
    routeOverridesSelection,
    currentRoute,
    focusable,
    fixedCurrent,
    hasRecord,
    selectProject(key: string | null) {
      if (key !== null && !key.startsWith("training:") && !projects.some(item => item.id === key)) return;
      setStored(previous => previous.owner === owner
        ? { owner, fixed: key === projectKey ? previous.fixed : {}, focus: { kind: "project", key }, dismissedInspection: reportKey ?? undefined }
        : previous);
    },
    selectModel(route: ModelsRoute) {
      setStored(previous => previous.owner === owner
        ? { ...previous, focus: { kind: "model", route, projectKey }, inspection: undefined }
        : previous);
    },
    selectBenchmark(benchmark: Pick<VerifiedBenchmarkInputs, "label" | "route">) {
      setStored(previous => {
        if (previous.owner !== owner) return previous;
        const existing = previous.focus?.kind === "benchmark" && modelsPath(previous.focus.route) === modelsPath(benchmark.route)
          ? previous.focus : null;
        return { ...previous, focus: existing ?? { kind: "benchmark", ...benchmark, projectKey, links: [] },
          inspection: undefined, dismissedInspection: undefined };
      });
    },
    focusCurrent() {
      if (!currentRoute || !focusable) return;
      const focus: Focus | null = focusable === "model" ? { kind: "model", route: currentRoute, projectKey }
        : benchmarkInputs ? { kind: "benchmark", ...benchmarkInputs, projectKey } : null;
      if (focus) setStored({ ...current, focus, inspection: undefined, dismissedInspection: reportKey ?? undefined });
    },
    followChat() {
      setStored(previous => previous.owner === owner
        ? { owner, fixed: {}, focus: null, dismissedInspection: reportKey ?? undefined }
        : previous);
    },
    toggleFixed() {
      if (!currentRoute || !hasRecord) return;
      const fixed = { ...current.fixed };
      if (fixedCurrent) delete fixed[currentRoute.page];
      else if (!fixed[currentRoute.page]) fixed[currentRoute.page] = currentRoute;
      else return;
      setStored({ ...current, fixed });
    },
    hasFixed(page: ModelsPage) {
      return Boolean(current.fixed[page]);
    },
    routeFor(page: ModelsPage, browseAll = false): ModelsRoute {
      const fixed = current.fixed[page];
      if (!browseAll && fixed) return fixed;
      if (!browseAll) {
        const direct = relatedLinks.filter(link => link.route.page === page);
        if (direct.length === 1) return direct[0]!.route;
      }
      if (!browseAll && current.focus?.kind === "model" && ["models", "runs", "serving"].includes(page)) {
        return modelsLocation(page, current.focus.route.modelId, { area: current.focus.route.area });
      }
      if (!browseAll && current.focus?.kind === "benchmark" && page === "experiments") {
        return current.focus.route;
      }
      return page === "models" ? modelsLocation()
        : modelsLocation(page, null, { area: "console", projectId: !browseAll ? hostedProject?.id : undefined });
    },
  };
}
