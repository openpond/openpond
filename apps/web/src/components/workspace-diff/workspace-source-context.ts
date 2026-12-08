import { createContext, useContext } from "react";
import type { FileLocationRange } from "../../lib/file-locations";
import type { DesktopRoute } from "../labs/lab-primary-tab-state";

export type WorkspaceReadOnlySource = {
  kind: "hosted-grader" | "local-grader" | "native-skill" | "skill-package";
  owner: string;
  revision: string;
  path: string;
  content: string;
  range?: FileLocationRange;
};

export type WorkspaceSourceRequest = {
  read: (signal: AbortSignal) => Promise<WorkspaceReadOnlySource | null>;
  matchesSelection: () => boolean;
  origin?: DesktopRoute;
};

export const WorkspaceSourceContext = createContext<{
  open: (source: WorkspaceReadOnlySource, origin?: DesktopRoute) => void;
  request: (source: WorkspaceSourceRequest | null) => void;
} | null>(null);
export const useOpenWorkspaceSource = () => useContext(WorkspaceSourceContext)?.open;
