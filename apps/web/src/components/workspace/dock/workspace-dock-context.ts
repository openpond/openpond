import { createContext, useContext } from "react";
import type { useWorkspaceDockController } from "./WorkspaceDock";

const WorkspaceDockContext = createContext<ReturnType<typeof useWorkspaceDockController> | null>(null);
export const WorkspaceDockProvider = WorkspaceDockContext.Provider;
export const WorkspaceDockHeaderContext = createContext<HTMLElement | null>(null);

export function useWorkspaceDock() {
  const dock = useContext(WorkspaceDockContext);
  if (!dock) throw new Error("Workspace docking requires its provider.");
  return dock;
}
