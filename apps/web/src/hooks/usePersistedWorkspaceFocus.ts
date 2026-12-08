import { useEffect, useRef } from "react";
import type { ProjectMembershipOrigin } from "@openpond/contracts";
import type { useDesktopTrainingProjects } from "./useDesktopTrainingProjects";

type TrainingProjects = ReturnType<typeof useDesktopTrainingProjects>;

export function usePersistedWorkspaceFocus({
  ready, owner, projectId, canRestore, restore, hasFocus, routeOverridesSelection, trainingProjects,
  destinationProjectKey, destinationName, destinationOrigin, preferredHomeDestination, signedIn,
}: {
  ready: boolean;
  owner: string;
  projectId: string | undefined;
  canRestore: boolean;
  restore(projectId: string): void;
  hasFocus: boolean;
  routeOverridesSelection: boolean;
  trainingProjects: TrainingProjects;
  destinationProjectKey: string | null;
  destinationName: string | undefined;
  destinationOrigin: ProjectMembershipOrigin | undefined;
  preferredHomeDestination: string | null;
  signedIn: boolean;
}) {
  const savedFocus = trainingProjects.savedFocus?.focus;
  const restoredOwner = useRef<string | null>(null);
  const pendingSave = useRef<string | null>(null);
  const saveQueue = useRef(Promise.resolve());

  useEffect(() => {
    if (!ready || trainingProjects.savedFocusLoading || trainingProjects.savedFocusError ||
      (savedFocus && !hasFocus) || restoredOwner.current === owner) return;
    restoredOwner.current = owner;
    if (projectId && canRestore) restore(projectId);
  }, [ready, owner, projectId, canRestore, restore, hasFocus, savedFocus, trainingProjects.savedFocusLoading, trainingProjects.savedFocusError]);

  useEffect(() => {
    if (routeOverridesSelection || trainingProjects.savedFocusLoading || (trainingProjects.savedFocusError && !hasFocus) ||
      (!hasFocus && (savedFocus || destinationProjectKey)) ||
      (!trainingProjects.resolved && signedIn && !trainingProjects.savedFocus)) return;
    const destination = destinationOrigin && destinationName ? { origin: destinationOrigin, name: destinationName } : null;
    // A transient catalog failure must not discard a verified destination.
    if (!trainingProjects.resolved && savedFocus?.destination &&
      savedFocus.projectKey === destinationProjectKey && !destination) return;
    const focus = {
      projectKey: destinationProjectKey,
      destination,
      destinationExplicit: trainingProjects.catalog
        ? destinationProjectKey === null && Boolean(preferredHomeDestination) && preferredHomeDestination === destinationOrigin?.projectKey
        : savedFocus?.destinationExplicit,
    };
    const key = JSON.stringify([owner, focus]);
    if (pendingSave.current === key) return;
    pendingSave.current = key;
    saveQueue.current = saveQueue.current.then(async () => {
      if (pendingSave.current === key) await trainingProjects.rememberFocus(focus);
    }).catch(() => {
      if (pendingSave.current === key) pendingSave.current = null;
    });
  }, [destinationProjectKey, destinationName, destinationOrigin, hasFocus, owner, preferredHomeDestination,
    routeOverridesSelection, savedFocus, signedIn, trainingProjects]);
}
