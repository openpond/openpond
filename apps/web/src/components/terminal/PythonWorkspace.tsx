import { createContext, useContext, useState, type ReactNode } from "react";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";

type Frame = { path: string; line: number };
export type PythonSelection = { path: string; code: string; line: number };
type State = { owner: string; frame?: Frame; selection?: PythonSelection };
type Bridge = State & {
  stage: (selection?: PythonSelection) => void;
  reveal: (frame?: Frame) => void;
  showVariables: () => void;
  root: string | null;
  appId: string | null;
};
const Context = createContext<Bridge | null>(null);
export const PythonFileContext = createContext(false);
export const usePythonWorkspace = () => useContext(Context);

export function PythonWorkspace({
  owner,
  root,
  appId,
  children,
}: {
  owner: string;
  root: string | null;
  appId: string | null;
  children: ReactNode;
}) {
  const dock = useWorkspaceDock();
  const [state, setState] = useState<State>({ owner });
  if (state.owner !== owner) setState({ owner });
  return (
    <Context.Provider
      value={{
        ...(state.owner === owner ? state : { owner }),
        root,
        appId,
        showVariables: () => dock.reveal("variables"),
        stage(selection) {
          setState((prev) => (prev.owner === owner ? { ...prev, selection } : prev));
          if (selection) dock.open("terminal");
        },
        reveal(frame) {
          setState((prev) => (prev.owner === owner ? { ...prev, frame } : prev));
          if (frame) dock.reveal("editor");
        },
      }}
    >
      {children}
    </Context.Provider>
  );
}
