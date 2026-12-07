import { createContext, useContext } from "react";

export type WorkspaceReadOnlySource = {
  owner: string;
  path: string;
  content: string;
};

export type WorkspaceSourceRequest = {
  read: (signal: AbortSignal) => Promise<WorkspaceReadOnlySource>;
  matchesSelection: () => boolean;
};

export const WorkspaceSourceContext = createContext<{
  open: (source: WorkspaceReadOnlySource) => void;
  request: (source: WorkspaceSourceRequest | null) => void;
} | null>(null);
export const useOpenWorkspaceSource = () => useContext(WorkspaceSourceContext)?.open;
