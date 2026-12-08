import { createContext, useContext } from "react";
import type { FileLocationRange } from "../../lib/file-locations";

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
};

export const WorkspaceSourceContext = createContext<{
  open: (source: WorkspaceReadOnlySource) => void;
  request: (source: WorkspaceSourceRequest | null) => void;
} | null>(null);
export const useOpenWorkspaceSource = () => useContext(WorkspaceSourceContext)?.open;
