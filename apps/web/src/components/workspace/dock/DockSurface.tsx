import {
  createContext, useContext, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { DockviewReact, type DockviewApi, type IDockviewPanelProps } from "dockview-react";
import { WorkspaceCommandMenu } from "../ui/WorkspaceFrame";
import { addDefaultChatLayout, dockOptions } from "./dock-placement";
import { WorkspaceDockProvider, useWorkspaceDock } from "./workspace-dock-context";
import { isWorkspaceTool, workspaceTool, type WorkspaceToolId } from "./workspace-tools";
import { ToolAddTab, ToolHeaderActions, ToolScopeLabels, ToolTab } from "./WorkspaceDockTabs";

function ToolBody({ api }: IDockviewPanelProps) {
  const dock = useWorkspaceDock();
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => slot.current && isWorkspaceTool(api.id) ? dock.mountHost(api.id, slot.current) : undefined, [api.id]);
  return <div ref={slot} className="workspace-dock-slot" />;
}

function EmptyDock() {
  const dock = useWorkspaceDock();
  return <div className="workspace-dock-empty">
    <p>Nothing is open</p>
    <div className="workspace-dock-empty-actions">
      <button type="button" className="training-button" onClick={() => { dock.reveal("chat"); dock.onNewChat(); }}>New chat</button>
      <WorkspaceCommandMenu label="Open tool" showLabel searchable triggerClassName="workspace-dock-empty-open"
        actions={dock.tools.map(id => ({ id, label: workspaceTool(id).label, action: () => dock.open(id) }))} />
    </div>
  </div>;
}

type Labels = Partial<Record<WorkspaceToolId, string>>;
type Dock = ReturnType<typeof useWorkspaceDock>;
type Target = { dock: Dock; labels: Labels };
type Starter = {
  element: HTMLDivElement;
  view?: DockviewApi;
  claimed?: boolean;
  publish?: (target: Target | null) => void;
};
const StartupContext = createContext<Starter | null>(null);
const Attached = createContext(true);

// Dockview can lay out groups while the server opens the home. Do not mount
// panel content, keyboard actions or menus until we know the workspace owner.
function whenAttached<P extends object>(Component: ComponentType<P>) {
  return function WhenAttached(props: P) {
    return useContext(Attached) ? <Component {...props} /> : null;
  };
}

const components = { tool: whenAttached(ToolBody) };
const tabs = { tool: whenAttached(ToolTab) };
const Left = whenAttached(ToolAddTab);
const Right = whenAttached(ToolHeaderActions);
const Empty = whenAttached(EmptyDock);

export function DockSurface({ labels, onReady }: { labels: Labels; onReady(view: DockviewApi): void }) {
  return <ToolScopeLabels.Provider value={labels}>
    <DockviewReact {...dockOptions} components={components} tabComponents={tabs}
      watermarkComponent={Empty} leftHeaderActionsComponent={Left} rightHeaderActionsComponent={Right}
      onReady={({ api }) => onReady(api)} />
  </ToolScopeLabels.Provider>;
}

function InitialGrid({ starter }: { starter: Starter }) {
  // Undefined while preparing, null after disposal. Never transfer a live
  // grid across project or account changes.
  const [target, setTarget] = useState<Target | null>();
  const waiting = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    starter.publish = setTarget;
    if (!starter.claimed) waiting.current?.append(starter.element);
    return () => { starter.publish = undefined; };
  }, [starter]);

  if (target === null) return null;
  return <>
    {!target && <div ref={waiting} className="workspace-dock-staging" aria-hidden inert />}
    {createPortal(<Attached.Provider value={!!target}>
      <WorkspaceDockProvider value={target?.dock ?? null}>
        <DockSurface labels={target?.labels ?? {}} onReady={view => {
          starter.view = view;
          addDefaultChatLayout(view, true);
        }} />
      </WorkspaceDockProvider>
    </Attached.Provider>, starter.element)}
  </>;
}

export function StartupDock({ children }: { children: ReactNode }) {
  const [starter] = useState<Starter | null>(() => {
    if (!globalThis.window?.openpond) return null;
    const element = document.createElement("div");
    element.className = "workspace-dock-prepared";
    return { element };
  });
  if (!starter) return children;
  return <StartupContext.Provider value={starter}>
    <InitialGrid starter={starter} />
    {children}
  </StartupContext.Provider>;
}

// Only the first, confirmed default layout can take the prepared grid.
// Saved layouts and slower reads use the normal scoped restore path.
export function usePreparedGrid(dock: Dock, labels: Labels) {
  const starter = useContext(StartupContext);
  const [view] = useState(() => starter && !starter.claimed && dock.starterLayout ? starter.view : undefined);
  useLayoutEffect(() => {
    if (!starter) return;
    const host = dock.viewport.current;
    if (!view || !host) {
      if (!starter.claimed) {
        starter.claimed = true;
        starter.view = undefined;
        starter.publish?.(null);
      }
      return;
    }
    starter.claimed = true;
    host.prepend(starter.element);
    dock.connect(view, true);
    return () => {
      starter.element.remove();
      // Strict Mode replays layout effects in the same task.
      queueMicrotask(() => {
        if (starter.element.isConnected) return;
        starter.view = undefined;
        starter.publish?.(null);
      });
    };
  }, [starter, view]);
  useLayoutEffect(() => {
    if (view) starter?.publish?.({ dock, labels });
  }, [starter, view, dock, labels]);
  return Boolean(view);
}
