import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import type { PythonDebugState } from "@openpond/contracts";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import type { ClientConnection } from "../../api/api-client";

const DebugRuntime = lazy(() => import("./PythonDebugRuntime"));

type Frame = { path: string; line: number };
export type PythonSelection = Frame & { code: string; mode?: "file" | "cell" | "selection" };
export type DebugIntent =
  | { command: "show" | "stop" | "next" | "stepIn" | "stepOut" | "continue" }
  | { command: "toggle"; path: string; line: number }
  | { command: "launch"; path: string; code: string };
export type DebugLocation = {
  status?: PythonDebugState["status"];
  frame?: Frame;
  points: { path: string; lines: number[] }[];
};
type Editor = { path: string; source: () => string };
type State = {
  owner: string;
  frame?: Frame;
  selection?: PythonSelection;
  environment?: boolean;
  interpreter?: string;
  editor?: Editor;
  debug?: DebugLocation;
  intent?: DebugIntent;
};
type Bridge = State & {
  stage: (selection?: PythonSelection) => void;
  reveal: (frame?: Frame) => void;
  showVariables: () => void;
  configure: (open: boolean) => void;
  select: (interpreter?: string) => void;
  registerEditor: (editor: Editor) => () => void;
  dispatch: (intent: DebugIntent) => void;
  debugSlot: (node: HTMLDivElement | null) => void;
  connection: ClientConnection | null;
  root: string | null;
  appId: string | null;
};
const Context = createContext<Bridge | null>(null);
export const PythonFileContext = createContext(false);
export const usePythonWorkspace = () => useContext(Context);

// Keep only routing and editor references in the shell. A debug session owns
// its socket independently of whether the Variables dock is currently visible.
export function PythonWorkspace({
  owner,
  root,
  appId,
  connection,
  children,
}: {
  owner: string;
  root: string | null;
  appId: string | null;
  connection: ClientConnection | null;
  children: ReactNode;
}) {
  const dock = useWorkspaceDock();
  const [state, setState] = useState<State>({ owner });
  const [slot, debugSlot] = useState<HTMLDivElement | null>(null);
  if (state.owner !== owner) setState({ owner });
  const change = useCallback(
    (patch: Partial<State>) => {
      setState((prev) => (prev.owner === owner ? { ...prev, ...patch } : prev));
    },
    [owner],
  );
  const registerEditor = useCallback(
    (editor: Editor) => {
      change({ editor });
      return () =>
        setState((prev) => (prev.editor === editor ? { ...prev, editor: undefined } : prev));
    },
    [change],
  );
  const publish = useCallback((debug: DebugLocation) => change({ debug }), [change]);
  function showVariables() {
    dock.reveal("variables");
  }
  return (
    <Context.Provider
      value={{
        ...state,
        root,
        appId,
        connection,
        registerEditor,
        debugSlot,
        showVariables,
        dispatch(intent) {
          change({ intent });
          if (intent.command === "show" || intent.command === "launch") showVariables();
        },
        reveal(frame) {
          change({ frame });
          if (frame) dock.reveal("editor");
        },
        select(interpreter) {
          change({ interpreter });
        },
        configure(environment) {
          change({ environment });
          if (environment) dock.reveal("terminal");
        },
        stage(selection) {
          change({ selection });
          if (selection) dock.reveal("terminal");
        },
      }}
    >
      {children}
      {state.owner === owner && state.intent && (
        <Suspense fallback={null}>
          <DebugRuntime key={owner} slot={slot} intent={state.intent} publish={publish} />
        </Suspense>
      )}
    </Context.Provider>
  );
}
