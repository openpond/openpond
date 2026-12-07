import { useLayoutEffect, useRef } from "react";
import type { ProjectMembershipResource } from "@openpond/contracts";
import { useAppToast } from "../app/AppToastContext";
import { isConnectionErrorMessage } from "../lib/error-messages";
import { useProjectMemberships } from "./useProjectMemberships";

export function useProjectResourceLink() {
  const { projectKey, owner, link, has } = useProjectMemberships();
  const toast = useAppToast();
  const selection = JSON.stringify([owner, projectKey]);
  const activeSelection = useRef<string | null>(selection);
  useLayoutEffect(() => {
    activeSelection.current = selection;
    return () => { activeSelection.current = null; };
  }, [selection]);
  return async (resource: ProjectMembershipResource) => {
    if (!projectKey) return true;
    if (activeSelection.current !== selection) return false;
    try {
      if (!has(projectKey, resource)) await link(projectKey, resource);
      return activeSelection.current === selection;
    } catch (error) {
      if (activeSelection.current === selection) {
        const detail = error instanceof Error ? error.message : "Link the saved resource from Projects.";
        if (!isConnectionErrorMessage(detail)) toast?.(`Saved ${resource.kind}. Could not link it to the project. ${detail}`, "error");
      }
      return false;
    }
  };
}
