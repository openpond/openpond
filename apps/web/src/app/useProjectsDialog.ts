import { useEffect, useRef, useState } from "react";
import type { DesktopTrainingProjects } from "../hooks/useDesktopTrainingProjects";
import { desktopPath, replaceDesktopProjectsRoute, type DesktopRoute } from "../components/labs/lab-primary-tab-state";
import type { SidebarProjectItem } from "../lib/app-models";

export type ProjectFolderBrowse = { projectKey: string; project: SidebarProjectItem; folder: string };

export function useProjectsDialog({
  owner, route, training, selectProject, showToast,
}: {
  owner: string;
  route: DesktopRoute | null;
  training: DesktopTrainingProjects;
  selectProject(id: string, onSelected: () => void): Promise<void>;
  showToast(message: string, severity: "info" | "error"): void;
}) {
  const [selection, setSelection] = useState<{ owner: string; route: DesktopRoute | null; projectId: string | null } | null>(null);
  const [browseRequest, setBrowseRequest] = useState<(ProjectFolderBrowse & { owner: string }) | null>(null);
  const current = useRef({ owner, route });
  current.current = { owner, route };
  const previousRoute = useRef<{ owner: string; route: DesktopRoute | null }>({ owner, route: null });
  const sequence = useRef(0);
  const direct = route?.kind === "view" && route.view === "projects" ? route : null;
  if (!direct || previousRoute.current.owner !== owner) {
    previousRoute.current = { owner, route: direct || (route?.kind === "view" && route.view === "apps") ? null : route };
  }
  const active = selection?.owner === owner && selection.route === route ? selection : null;
  const projectId = active ? active.projectId : direct?.projectId ?? null;
  useEffect(() => {
    setSelection(selection => selection?.owner === owner && selection.route === route ? selection : null);
  }, [route, owner]);
  useEffect(() => {
    setBrowseRequest(request => request?.owner === owner ? request : null);
  }, [owner]);

  function close() {
    if (current.current.owner !== owner) return;
    sequence.current++;
    setSelection(null);
    if (direct && replaceDesktopProjectsRoute(direct, previousRoute.current.route)) {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>(".workspace-project-picker button")?.focus();
      });
    }
  }

  async function open(id: string | null) {
    const request = ++sequence.current;
    const destination = direct ? { ...direct, projectId: id ?? undefined } : null;
    const isCurrent = () => current.current.owner === owner && request === sequence.current && (destination
      ? window.location.pathname === desktopPath(destination)
      : current.current.route === route);
    if (direct && destination) {
      if (!replaceDesktopProjectsRoute(direct, destination)) return;
    } else setSelection({ owner, route, projectId: id });
    const catalog = training.catalog;
    if (!id || !catalog || (id !== `training:${catalog.personalProjectId}` && id !== `training:${catalog.sharedProjectId}`)) return;
    try {
      const status = await training.assignDefaultResources(isCurrent);
      if (!isCurrent()) return;
      const blocked = Object.entries(status?.blocked ?? {});
      if (blocked.length) showToast(
        `Some existing resources still need a project. ${blocked.map(([code, count]) => `${count} ${code.replaceAll("_", " ")}`).join(", ")}.`, "info");
    } catch (error) {
      if (isCurrent()) showToast(error instanceof Error ? error.message : "Could not assign existing resources to their projects.", "error");
    }
  }

  return {
    open,
    close,
    shown: Boolean(active || direct),
    projectId,
    browseRequest: browseRequest?.owner === owner ? browseRequest : null,
    finishBrowse: () => setBrowseRequest(null),
    browseInProject(project: SidebarProjectItem, folder: string) {
      if (!projectId) return;
      void selectProject(projectId, () => {
        close();
        setBrowseRequest({ owner, projectKey: projectId, project, folder });
      });
    },
  };
}
