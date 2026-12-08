import { removeFromGeometry } from "./dock-geometry-migration";
import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode,
  type MouseEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { DockviewReact, Orientation, type DockviewApi, type IDockviewHeaderActionsProps, type IDockviewPanelProps, type IDockviewPanelHeaderProps, type SerializedDockview } from "dockview-react";
import { arrangeAroundChat } from "./chat-columns";
import { researchInputs, researchLayout, researchSize } from "./research-layout";
import { DockContextMenu, RailInsertion } from "./DockContextMenu";
import { DockKeyboardDividers } from "./DockKeyboardDividers";
import { Maximize2, Minimize2, MoreHorizontal, X } from "lucide-react";
import { WorkspaceDockHeaderContext, useWorkspaceDock } from "./workspace-dock-context";
import { WorkspaceCommandMenu } from "../ui/WorkspaceFrame";
import { useAppToast } from "../../../app/AppToastContext";
import { consoleTools, dockPositions, isConsoleTool, isWorkspaceTool, type DockPosition, type WorkspaceToolId, workspaceTool, workspaceToolIds } from "./workspace-tools";
import { compactLayout } from "./compact-layout";
import { addWorkspacePanel, closeDockPanel, defaultTabGroup, dockOptions, loadDockGeometry, minDockSize, oppositeDefaultTarget, placeWorkspacePanel, proposeDockPlacement, revealWorkspaceToolsTogether, type DockTarget } from "./dock-placement";
import { baseArrangement, useWorkspaceLayouts, WorkspaceLayoutMenu, type WorkspaceLayout } from "./workspace-layouts";
import type { DockRailSide } from "./layout-record";
import "dockview-react/dist/styles/dockview.css";
import "../../../styles/workspace/dock.css";
import "../../../styles/workspace/collection-search.css";

type ToolActivation = (id: WorkspaceToolId, shown: boolean) => void;
type DockProps = {
  scope: string;
  conversations: boolean;
  onOpenHiddenTool?: (id: WorkspaceToolId, reveal: () => void) => boolean;
  onToolActivation: ToolActivation;
  onNewChat: () => void;
  onArrangementApplied: (open: ReadonlySet<string>) => void;
};
type Proposal = NonNullable<ReturnType<typeof proposeDockPlacement>>;
type Menu = { id: WorkspaceToolId; x: number; y: number; origin: HTMLElement; group?: string } | "customize";
type Drag = {
  id: WorkspaceToolId;
  source: "rail" | "tab";
  geometry: SerializedDockview;
  target?: DockTarget;
  preview?: Proposal | null;
  insert?: { side: DockRailSide; id?: WorkspaceToolId; after: boolean };
};
type Placement = WorkspaceLayout["placements"][string];
type Preset = "Chat" | "Research" | "Develop";
const defaultHidden = workspaceToolIds.filter(id => workspaceTool(id).shortcut === false);
const initialTools = ["chat", "conversations"] as const;
const defaultChatTools = new Set<WorkspaceToolId>([...initialTools, "agents"]);
const defaultRailPins = ["chat", "conversations", "models", "benchmarks", "results", "editor", "files", "browser", "datasets", "graders", "terminal", "logs"];
const labels = new Map(dockPositions);

function isLegacyChatLayout(layout: WorkspaceLayout) {
  const { orientation, root } = layout.geometry.grid;
  return baseArrangement(layout) === "Chat" && !layout.customized && !Object.keys(layout.placements).length &&
    orientation === Orientation.HORIZONTAL && Array.isArray(root.data) && root.data.length === 2 &&
    root.data.every(({ data }, index) => !Array.isArray(data) && data.views.length === 1 &&
      data.views[0] === (index === 0 ? "conversations" : "chat"));
}

function addDefaultAutomations(view: DockviewApi) {
  const conversations = view.getPanel("conversations");
  if (conversations) addWorkspacePanel(view, "agents", { referenceGroup: conversations.group.id, direction: "below" });
  else placeWorkspacePanel(view, "agents", { position: "left" });
}

function addDefaultChatLayout(view: DockviewApi, conversations: boolean) {
  const chat = addWorkspacePanel(view, "chat");
  if (conversations) placeWorkspacePanel(view, "conversations", { position: "left" });
  addDefaultAutomations(view);
  chat.api.setActive();
}

export function useWorkspaceDockController({ scope, conversations, onOpenHiddenTool, onToolActivation, onArrangementApplied, onNewChat }: DockProps) {
  const layouts = useWorkspaceLayouts(scope);
  const toast = useAppToast();
  const viewport = useRef<HTMLDivElement>(null);
  const parking = useRef<HTMLDivElement>(null);
  const api = useRef<DockviewApi | null>(null);
  const subscriptions = useRef<Array<{ dispose(): void }>>([]);
  const dragCleanup = useRef<(() => void) | null>(null);
  const hosts = useRef(new Map<WorkspaceToolId, HTMLElement>());
  const headerHosts = useRef(new Map<WorkspaceToolId, HTMLElement>());
  const readyTools = useRef(new Set<WorkspaceToolId>(initialTools));
  const placements = useRef<WorkspaceLayout["placements"]>({});
  const pins = useRef(new Set<string>(defaultRailPins));
  const railSides = useRef<NonNullable<WorkspaceLayout["railSides"]>>({});
  const resume = useRef<WorkspaceLayout["resume"]>({});
  const arrangement = useRef<Preset>("Chat");
  const customized = useRef(false);
  const previous = useRef<WorkspaceLayout | null | undefined>(undefined);
  const changing = useRef(false);
  const lastGeometry = useRef("");
  const saveFrame = useRef<number | null>(null);
  const compactGeometry = useRef<SerializedDockview | null>(null);
  const short = useRef({ order: [] as string[], hidden: defaultHidden as string[] });
  const pending = useRef(new Set<WorkspaceToolId>());
  const [revision, setRevision] = useState(0);
  const [menuState, setMenu] = useState<Menu | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const refresh = () => setRevision(value => value + 1);
  const available = (id: WorkspaceToolId) => id !== "conversations" || conversations;
  const listed = (id: WorkspaceToolId) => available(id) && !workspaceTool(id).internal;
  const eligible = workspaceToolIds.filter(listed);
  const tools = [...new Set([...short.current.order.filter(isWorkspaceTool), ...eligible])].filter(listed);
  const activated = useRef(onToolActivation);
  activated.current = onToolActivation;

  function host(id: WorkspaceToolId) {
    let element = hosts.current.get(id);
    if (!element) {
      element = document.createElement("div");
      element.className = "workspace-dock-host";
      element.dataset.dockTool = id;
      hosts.current.set(id, element);
    }
    return element;
  }

  function mountHost(id: WorkspaceToolId, target: HTMLElement) {
    const element = host(id);
    target.append(element);
    return () => {
      if (element.parentElement === target) parking.current?.append(element);
    };
  }

  function headerHost(id: WorkspaceToolId) {
    let element = headerHosts.current.get(id);
    if (!element) {
      element = document.createElement("div");
      element.className = "workspace-dock-header-slot";
      headerHosts.current.set(id, element);
    }
    return element;
  }

  function snapshot(view: DockviewApi): WorkspaceLayout {
    return {
      geometry: compactGeometry.current ?? view.toJSON(),
      order: short.current.order,
      hidden: short.current.hidden,
      pins: [...pins.current],
      railSides: { ...railSides.current },
      placements: { ...placements.current },
      resume: { ...resume.current },
      arrangement: arrangement.current,
      customized: customized.current,
    };
  }

  function store({ immediate = false } = {}) {
    const view = api.current;
    if (!view || changing.current || !layouts.ready) return;
    const save = () => {
      saveFrame.current = null;
      if (view !== api.current || changing.current) return;
      const next = snapshot(view);
      const fingerprint = JSON.stringify(next);
      if (lastGeometry.current === fingerprint) return;
      lastGeometry.current = fingerprint;
      previous.current = next;
      layouts.save(next);
    };
    if (saveFrame.current !== null) cancelAnimationFrame(saveFrame.current);
    if (immediate) save();
    else saveFrame.current = requestAnimationFrame(save);
  }

  function remember(id: WorkspaceToolId, position?: DockPosition) {
    const view = api.current;
    const panel = view?.getPanel(id);
    if (!view || !panel || compactGeometry.current) return;
    const { width, height } = panel.group.element.getBoundingClientRect();
    if (!width || !height) return;
    placements.current[id] = {
      group: panel.group.id, position: position ?? placements.current[id]?.position ?? workspaceTool(id).position,
      width, height,
    };
  }

  function remove(id: WorkspaceToolId) {
    const view = api.current;
    if (!view?.getPanel(id)) return;
    remember(id);
    const saved = placements.current[id];
    if (saved && !compactGeometry.current && !view.hasMaximizedGroup()) {
      placements.current[id] = { ...saved, reopen: reopenPosition(view, id) };
    }
    if (compactGeometry.current) compactGeometry.current = removeFromGeometry(compactGeometry.current, id);
    closeDockPanel(view, id);
    if (compactGeometry.current) fitViewport(true);
    activated.current(id, false);
    refresh();
    store({ immediate: true });
  }

  function currentTool(id: WorkspaceToolId) { return api.current?.getPanel(id); }
  function isActive(id: WorkspaceToolId) { return api.current?.activePanel?.id === id; }
  function isVisible(id: WorkspaceToolId) { return Boolean(currentTool(id)?.api.isVisible); }
  function open(id: WorkspaceToolId) {
    if (layouts.ready && api.current && !isVisible(id) && onOpenHiddenTool?.(id, () => reveal(id, false))) return;
    reveal(id, true);
  }
  // A split adds the same minimum size on either side of a group. Try both
  // axes, starting with the largest available card, before covering a tool.
  function splitCard(id: WorkspaceToolId, deliberate: boolean) {
    const view = api.current;
    if (!view || (!deliberate && compactGeometry.current)) return false;
    const source = view.getPanel(id)?.group;
    const groups = view.groups.map(group => ({ group, box: group.element.getBoundingClientRect() }))
      .sort((a, b) => Number(b.group === source) - Number(a.group === source) ||
        b.box.width * b.box.height - a.box.width * a.box.height);
    for (const { group, box } of groups) {
      const across = box.width / workspaceTool(id).width >= box.height / 160;
      const side = railSide(id);
      const targets: DockPosition[] = across ? [side, "bottom"] : ["bottom", side];
      for (const position of targets) {
        if (applyPlacement(id, { group: group.id, position }, deliberate)) return true;
      }
    }
    return false;
  }

  function reveal(id: WorkspaceToolId, notify: boolean) {
    if (!available(id)) return;
    const tool = workspaceTool(id);
    if (tool.launcher) { activated.current(id, true); return; }
    readyTools.current.add(id);
    const view = api.current;
    if (!view || !layouts.ready) { pending.current.add(id); return; }
    const panel = view.getPanel(id);
    // A legacy sidebar visibility change does not add another card to the
    // explicit Research arrangement. The rail can still open Conversations.
    if (!notify && !panel && id === "conversations" && view.getPanel("chat")?.group.id === "research-chat") return;
    if (panel) {
      if (view.hasMaximizedGroup() && !panel.api.isMaximized()) view.exitMaximizedGroup();
      panel.api.setActive();
      refresh();
    } else {
      const remembered = placements.current[id];
      const reopen = remembered?.reopen;
      const neighbor = reopen?.neighbor ? view.getPanel(reopen.neighbor)?.group : undefined;
      const legacyGroup = !reopen && remembered?.group ? view.getGroup(remembered.group) : undefined;
      const target: DockTarget = reopen && (!reopen.neighbor || neighbor)
        ? { position: reopen.position, group: neighbor?.id, index: reopen.index }
        : legacyGroup ? { position: "center", group: legacyGroup.id }
        : { position: preferredRailPlacement(id, !reopen && remembered && remembered.position !== "center" ? remembered.position : tool.position), intent: "default" };
      const opposite = oppositeDefaultTarget(view, target);
      if (!applyPlacement(id, target, false, remembered) && !(opposite && applyPlacement(id, opposite, false, remembered)) &&
        (isConsoleTool(id) || !splitCard(id, false))) {
        const tab = { position: "center" as const, group: defaultTabGroup(view, id) };
        if (!applyPlacement(id, tab, false)) {
          placeWorkspacePanel(view, id, tab, remembered);
          // Even the tab can exceed the narrow viewport's minimum width.
          // Keep the new tool when the wider geometry is restored.
          if (compactGeometry.current && viewport.current) {
            const original = compactGeometry.current;
            const restored = proposeDockPlacement(viewport.current, original, id, target, remembered, original.grid)
              ?? proposeDockPlacement(viewport.current, original, id, { position: "center" }, remembered, original.grid);
            compactGeometry.current = restored?.geometry ?? null;
          }
        }
        if (compactGeometry.current) fitViewport(true);
        if ((view.getPanel(id)?.group.panels.length ?? 0) > 1) {
          const message = `${tool.label} opened as a tab because another split would not fit. Drag its title to move it.`;
          setAnnouncement(message);
          toast?.(message, "info");
        }
      }
      if (notify) activated.current(id, true);
    }
    store({ immediate: true });
  }

  function syncOpenRailSides(view: DockviewApi) {
    for (const panel of view.panels) {
      if (!isWorkspaceTool(panel.id) || isConsoleTool(panel.id)) continue;
      const side = panelRailSide(view, panel.id);
      if (side) railSides.current[panel.id] = side;
    }
  }

  function applyPlacement(id: WorkspaceToolId, target: DockTarget, deliberate = true, size?: Placement, preview?: Proposal) {
    const view = api.current;
    const root = viewport.current;
    if (!view || !root || (!deliberate && compactGeometry.current && (target.position !== "center" || target.intent === "default"))) return false;
    const proposal = preview ?? proposeDockPlacement(root, view.toJSON(), id, target, size);
    // A deliberate split starts a new arrangement from the visible compact tabs.
    // Automatic opens keep the wider arrangement for the next resize.
    if (proposal && deliberate && target.position !== "center") compactGeometry.current = null;
    if (compactGeometry.current && proposal) {
      const original = compactGeometry.current;

      if (!original.panels[id]) {
        const expanded = proposeDockPlacement(root, original, id,
          { position: preferredRailPlacement(id, workspaceTool(id).position), intent: "default" }, size, original.grid);
        const restored = expanded ?? proposeDockPlacement(root, original, id,
          { position: "center", group: original.activeGroup }, size, original.grid);
        if (restored) compactGeometry.current = restored.geometry;
      }
    }
    if (!proposal) return false;
    const description = destination(target);
    const open = Boolean(view.getPanel(id));
    if (view.hasMaximizedGroup()) view.exitMaximizedGroup();
    readyTools.current.add(id);
    loadDockGeometry(view, proposal.geometry);
    remember(id, target.position);
    if (!compactGeometry.current) {
      const placedSide = !target.group ? positionRailSide(target.position) : undefined;
      if (placedSide && !isConsoleTool(id)) railSides.current[id] = placedSide;
      syncOpenRailSides(view);
    }
    if (deliberate) {
      customized.current = true;
      if (!open) activated.current(id, true);
      setAnnouncement(`${workspaceTool(id).label} moved to ${description}`);
      requestAnimationFrame(() => viewport.current?.querySelector<HTMLElement>(`[data-dock-tab="${id}"]`)?.focus());
    }
    refresh();
    store({ immediate: true });
    return true;
  }

  function load(layout: WorkspaceLayout | null, {
    preset = "Chat", researchTools = ["models", "benchmarks", "datasets", "graders"], upgradeChat = false, retainConnectionsSection = false,
  }: { preset?: Preset; researchTools?: readonly WorkspaceToolId[]; upgradeChat?: boolean; retainConnectionsSection?: boolean } = {}) {
    const view = api.current;
    if (!view) return;
    changing.current = true;
    const previouslyOpen = new Set(view.panels.map(panel => panel.id));
    compactGeometry.current = null;
    const { order, hidden, pins: savedPins } = layouts.shortcuts;
    // The old defaults hid Chat. An explicit shortcut edit always records an order.
    const preferredHidden = order.length ? hidden : hidden.filter(id => id !== "chat");
    short.current = { order, hidden: [...new Set([...preferredHidden, ...defaultHidden.filter(id => !order.includes(id))])] };
    placements.current = { ...layout?.placements };
    const inheritedPins = order.length
      ? eligible.filter(id => !short.current.hidden.includes(id))
      : defaultRailPins.filter(id => !short.current.hidden.includes(id) || id === "editor");
    pins.current = new Set(savedPins ?? [...inheritedPins, ...(layout?.pins ?? [])].filter(id => !preferredHidden.includes(id)));
    for (const id of consoleTools) pins.current.add(id);
    if (!order.length) pins.current.add("chat");
    railSides.current = { ...(layouts.shortcuts.railSides ?? layout?.railSides) };
    const connectionsSection = retainConnectionsSection ? resume.current["connections.section"] : undefined;
    resume.current = { ...layout?.resume, ...(connectionsSection ? { "connections.section": connectionsSection } : {}) };
    arrangement.current = layout ? baseArrangement(layout) : preset;
    customized.current = layout?.customized ?? preset !== "Chat";
    try {
      view.exitMaximizedGroup();
      view.clear();
      if (layout) {
        loadDockGeometry(view, layout.geometry, available);
        if (!view.panels.length) addDefaultChatLayout(view, conversations);
        if (upgradeChat) {
          const selected = view.activePanel;
          addDefaultAutomations(view);
          selected?.api.setActive();
        }
      } else if (preset === "Develop") {
        resume.current["editor.section"] = "changes";
        addWorkspacePanel(view, "editor");
        const chat = placeWorkspacePanel(view, "chat", { position: "left" });
        placeWorkspacePanel(view, "files", { position: "right" });
        placeWorkspacePanel(view, "terminal", { position: "bottom" });
        chat.api.setActive();
      } else if (preset === "Research") {
        addWorkspacePanel(view, "chat");
        for (const id of [...researchTools, "results"] as WorkspaceToolId[]) addWorkspacePanel(view, id);
        const { panels } = view.toJSON();
        const viewportSize = { width: Math.floor(view.width), height: Math.floor(view.height) };
        const minimum = researchSize(researchTools);
        if (viewportSize.width < minimum.width || viewportSize.height < minimum.height) {
          compactGeometry.current = researchLayout(panels, researchTools, {
            width: Math.max(viewportSize.width, minimum.width), height: Math.max(viewportSize.height, minimum.height),
          });
        }
        loadDockGeometry(view, researchLayout(panels, researchTools, viewportSize));
        view.getPanel("chat")?.api.setActive();
      } else {
        addDefaultChatLayout(view, conversations);
      }
      if (arrangement.current === "Chat" && !customized.current && view.getPanel("agents")) {
        resume.current["agents.section"] ??= "scheduled";
      }
      syncOpenRailSides(view);
      for (const panel of view.panels) if (isWorkspaceTool(panel.id)) {
        readyTools.current.add(panel.id);
        if (panel.id === "files" && resume.current["files.section"] === "outputs") continue;
        if (!previouslyOpen.has(panel.id) && !workspaceTool(panel.id).route && panel.id !== "chat") activated.current(panel.id, true);
      }
    } catch {
      view.clear();
      addDefaultChatLayout(view, conversations);
      toast?.("The saved workspace layout could not be opened.", "error");
    } finally {
      changing.current = false;
    }
    for (const id of pending.current) reveal(id, false);
    pending.current.clear();
    fitViewport();
    refresh();
  }

  function fitViewport(force = false) {
    const view = api.current;
    const root = viewport.current;
    if (!view || !root) return;
    const { width, height } = root.getBoundingClientRect();
    if (!width || !height) return;
    const original = compactGeometry.current;
    if (original) {
      const threshold = minDockSize(original.grid.root, original.grid.orientation);
      if (width >= threshold.width && height >= threshold.height) {
        compactGeometry.current = null;
        const selected = view.activePanel?.id;
        view.layout(width, height);
        loadDockGeometry(view, original);
        if (selected) view.getPanel(selected)?.api.setActive();
      } else {
        const inputs = researchInputs(original);
        if (force || view.width !== width || view.height !== height) {
          view.layout(width, height);
          loadDockGeometry(view, inputs ? researchLayout(original.panels, inputs, { width, height }, view.activePanel?.id)
            : compactLayout(original, { width, height }, view.activePanel?.id));
        }
      }
    }
    const geometry = view.toJSON();
    const minimum = minDockSize(geometry.grid.root, geometry.grid.orientation);
    if (!compactGeometry.current && view.groups.length > 1 && (minimum.width > width || minimum.height > height)) {
      compactGeometry.current = geometry;
      const active = view.activePanel?.id;
      const inputs = researchInputs(geometry);
      if (inputs) {
        view.layout(width, height);
        loadDockGeometry(view, researchLayout(geometry.panels, inputs, { width, height }, active));
      } else {
        view.layout(width, height);
        loadDockGeometry(view, compactLayout(geometry, { width, height }, active));
      }
    }
    view.layout(width, height);
    refresh();
  }

  function restoreCurrent(view: DockviewApi) {
    const current = layouts.current;
    previous.current = current;
    const upgradeChat = Boolean(current && conversations && isLegacyChatLayout(current));
    const { order, hidden, pins } = layouts.shortcuts;
    const upgradeChatShortcut = !order.length && (hidden.includes("chat") || (pins && !pins.includes("chat")));
    load(current, { upgradeChat });
    const save = !current || upgradeChat || upgradeChatShortcut;
    lastGeometry.current = save ? "" : JSON.stringify(snapshot(view));
    if (save) store({ immediate: true });
  }

  function connect(view: DockviewApi) {
    subscriptions.current.forEach(item => item.dispose());
    api.current = view;
    fitViewport();
    if (layouts.ready) restoreCurrent(view);
    subscriptions.current = [
      view.onDidActivePanelChange(refresh),
      view.onDidMaximizedGroupChange(refresh),
    ];
  }

  useLayoutEffect(() => {
    if (!api.current || !layouts.ready) return;
    if (previous.current === layouts.current) return;
    dragCleanup.current?.();
    restoreCurrent(api.current);
  }, [layouts.current, layouts.ready]);

  const layoutViewport = useRef(fitViewport);
  layoutViewport.current = fitViewport;
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      dragCleanup.current?.();
      layoutViewport.current();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => {
    dragCleanup.current?.();
    subscriptions.current.forEach(item => item.dispose());
    if (saveFrame.current !== null) cancelAnimationFrame(saveFrame.current);
  }, []);

  function destination(target: DockTarget) {
    const active = api.current?.groups.find(group => group.id === target.group)?.activePanel?.id;
    const name = active && isWorkspaceTool(active) ? workspaceTool(active).label : null;
    if (target.position === "center") return name ? `Tab with ${name}` : "Tab in center";
    const edge = labels.get(target.position);
    if (!name) return target.position === "left" || target.position === "right"
      ? `${edge} column (full height)` : `${edge} of workspace`;
    return target.position === "top" ? `Split above ${name}` : target.position === "bottom"
      ? `Split below ${name}` : `Split ${edge?.toLowerCase()} of ${name}`;
  }

  function railSide(id: WorkspaceToolId): DockRailSide {
    return railSides.current[id] ?? positionRailSide(workspaceTool(id).position) ?? "left";
  }

  function preferredRailPlacement(id: WorkspaceToolId, position: DockPosition): DockPosition {
    if (isConsoleTool(id)) return position;
    const side = railSides.current[id];
    if (!side) return position;
    if (!positionRailSide(position)) return !placements.current[id] ? side : position;
    if (position.startsWith("top-")) return `top-${side}`;
    if (position.startsWith("bottom-")) return `bottom-${side}`;
    return side;
  }

  function updateShortcuts(order: string[], hidden: string[]) {
    short.current = { order, hidden };
    refresh();
    store({ immediate: true });
  }

  function shortcutNeighbor(id: WorkspaceToolId, delta: number) {
    const peers = tools.filter(tool => railSide(tool) === railSide(id) && pins.current.has(tool) === pins.current.has(id) &&
      isConsoleTool(tool) === isConsoleTool(id));
    return peers[peers.indexOf(id) + delta];
  }

  function moveShortcut(id: WorkspaceToolId, delta: number) {
    const other = shortcutNeighbor(id, delta);
    if (other) moveShortcutToRail(id, railSide(id), other, delta > 0);
  }

  function moveShortcutToRail(id: WorkspaceToolId, side: DockRailSide, neighbor?: WorkspaceToolId, after = false) {
    if (neighbor === id) return;
    const view = api.current;
    const from = railSide(id);
    if (from === side && !neighbor && !after) return;
    if (view && view.getPanel(id) && from !== side) {
      const target: DockTarget = { position: side, intent: "default" };
      const existing = view.groups.find(group => group.panels.some(panel =>
        isWorkspaceTool(panel.id) && panelRailSide(view, panel.id) === side));
      if (!applyPlacement(id, target) && !(existing && applyPlacement(id, { position: "center", group: existing.id }))) {
        toast?.(`There is not enough room to move ${workspaceTool(id).label} to the ${side} rail.`, "info");
        return;
      }
    }
    if (from !== side && !view?.getPanel(id) && placements.current[id]) {
      placements.current[id] = { ...placements.current[id], position: side, reopen: { position: side } };
    }
    railSides.current[id] = side;
    const order = tools.filter(tool => tool !== id);
    const index = neighbor ? order.indexOf(neighbor) : -1;
    order.splice(index < 0 ? order.length : index + Number(after), 0, id);
    updateShortcuts(order, short.current.hidden);
    setAnnouncement(`${workspaceTool(id).label} shortcut moved to the ${side} rail`);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-workspace-rail="${side}"] [data-workspace-shortcut="${id}"]`)?.focus());
  }

  function startDrag(event: ReactPointerEvent, id: WorkspaceToolId, source: Drag["source"]) {
    const down = event.nativeEvent;
    const root = viewport.current;
    const view = api.current;
    if (!root || !view || event.button !== 0 || (source === "tab" && workspaceTool(id).launcher)) return;
    dragCleanup.current?.();
    const origin = event.currentTarget as HTMLElement;
    let current: Drag | null = null;
    const longPress = down.pointerType === "touch" ? window.setTimeout(() => {
      if (current) return;
      cleanup();
      preventClick();
      setMenu({ id, x: down.clientX, y: down.clientY, origin });
    }, 550) : null;
    const clearLongPress = () => { if (longPress !== null) window.clearTimeout(longPress); };
    const cleanup = () => {
      clearLongPress();
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", cancel);
      dragCleanup.current = null;
      setDrag(null);
    };
    function move(pointer: PointerEvent) {
      if (pointer.pointerId !== down.pointerId || !root || !view) return;
      const first = !current;
      if (!current) {
        if (Math.hypot(pointer.clientX - down.clientX, pointer.clientY - down.clientY) < 7) return;
        clearLongPress();
        current = { id, source, geometry: view.toJSON() };
        if (origin.isConnected) origin.setPointerCapture(pointer.pointerId);
      }
      if (pointer.cancelable) pointer.preventDefault();
      if (source === "rail") {
        const rail = document.elementFromPoint(pointer.clientX, pointer.clientY)?.closest("[data-workspace-rail]")
          ?.querySelector<HTMLElement>(".desktop-rail-destinations");
        const bounds = rail?.getBoundingClientRect();
        if (rail && bounds && pointer.clientX >= bounds.left && pointer.clientX <= bounds.right) {
          if (pointer.clientY <= bounds.top + 20) rail.scrollTop -= 12;
          if (pointer.clientY >= bounds.bottom - 20) rail.scrollTop += 12;
        }
      }
      const target = findDropTarget(root, view, pointer);
      const targetIdentity = JSON.stringify(target);
      const priorIdentity = JSON.stringify({ target: current.target, insert: current.insert });
      if (first || targetIdentity !== priorIdentity) {
        current = { ...current, ...target, preview: target.target && !workspaceTool(id).launcher
          ? proposeDockPlacement(root, current.geometry, id, target.target, placements.current[id]) : null };
        setDrag(current);
      }
    }
    function finish(pointer: PointerEvent) {
      if (pointer.pointerId !== down.pointerId) return;
      cleanup();
      if (!current) return;
      pointer.preventDefault();
      preventClick();
      if (current.insert) {
        moveShortcutToRail(id, current.insert.side, current.insert.id, current.insert.after);
      } else if (current.preview && current.target && JSON.stringify(current.geometry) === JSON.stringify(view?.toJSON())) {
        applyPlacement(id, current.target, true, placements.current[id], current.preview);
      }
    }
    function cancel() { if (current) preventClick(); cleanup(); }
    function key(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    dragCleanup.current = cleanup;
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
  }

  const focused = Boolean(api.current?.hasMaximizedGroup());
  function toggleFocus(id?: WorkspaceToolId) {
    const view = api.current;
    if (!view) return;
    const panel = id ? view.getPanel(id) : view.activePanel;
    if (view.hasMaximizedGroup()) view.exitMaximizedGroup();
    else panel?.api.maximize();
    refresh();
  }

  function openToolMenu(event: MouseEvent | KeyboardEvent, id: WorkspaceToolId, group?: string) {
    if ("key" in event && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    event.stopPropagation();
    const origin = event.currentTarget as HTMLElement;
    const bounds = origin.getBoundingClientRect();
    setMenu({ id, x: "clientX" in event && event.clientX ? event.clientX : bounds.left,
      y: "clientY" in event && event.clientY ? event.clientY : bounds.bottom, origin, group });
  }

  const setShortcut = (id: WorkspaceToolId, visible: boolean) => {
    if (isConsoleTool(id)) return;
    if (visible) pins.current.add(id);
    else pins.current.delete(id);
    const hidden = visible ? short.current.hidden.filter(tool => tool !== id) : [...new Set([...short.current.hidden, id])];
    updateShortcuts(tools, hidden);
  };
  const showAll = () => { pins.current = new Set(tools); updateShortcuts(tools, []); };
  const applyArrangement = (layout: WorkspaceLayout | null, preset?: Preset) => {
    load(layout, { preset, retainConnectionsSection: true });
    if (layout && isLegacyChatLayout(layout)) customized.current = true;
    onArrangementApplied(new Set(api.current?.panels.map(panel => panel.id) ?? []));
    store({ immediate: true });
  };
  const resetLayout = () => {
    const target = layouts.reset();
    if (target !== undefined) applyArrangement(target);
  };
  function arrangeColumns() {
    const view = api.current;
    const root = viewport.current;
    if (!view || !root) return;
    const geometry = arrangeAroundChat(view.toJSON(), root.clientWidth, root.clientHeight);
    if (!geometry) {
      toast?.("Open Chat and another tool, then make the window wide enough for the side columns.", "info");
      return;
    }
    if (!layouts.rememberArrangement(snapshot(view))) return;
    view.exitMaximizedGroup();
    compactGeometry.current = null;
    loadDockGeometry(view, geometry);
    syncOpenRailSides(view);
    for (const panel of view.panels) if (isWorkspaceTool(panel.id)) remember(panel.id, workspaceTool(panel.id).position);
    customized.current = true;
    refresh();
    store({ immediate: true });
    setAnnouncement("Arranged open tools around full-height Chat");
  }
  const menu = <WorkspaceLayoutMenu layouts={layouts} onApply={applyArrangement} onColumns={arrangeColumns}
    onPreset={preset => applyArrangement(null, preset)} focused={focused} onFocus={() => toggleFocus()} />;

  return {
    viewport, parking, connect, mountHost, host, headerHost, revision, drag, menu, menuState,
    ready: layouts.ready, resume: resume.current,
    setResume(id: WorkspaceToolId | "connections", reference: Record<string, string>) {
      const next = Object.fromEntries(Object.entries(resume.current).filter(([key]) => !key.startsWith(id + ".")));
      for (const [field, value] of Object.entries(reference)) next[id + "." + field] = value;
      if (JSON.stringify(next) === JSON.stringify(resume.current)) return;
      resume.current = next;
      refresh();
      store({ immediate: true });
    }, dismissMenu: () => setMenu(null),
    announcement, destination, focused, toggleFocus, resetLayout, onNewChat, tools, hidden: tools.filter(id => !pins.current.has(id)),
    open,
    reveal: (id: WorkspaceToolId) => reveal(id, false),
    revealTogether: (ids: readonly WorkspaceToolId[]) => revealWorkspaceToolsTogether(ids,
      id => reveal(id, false), id => currentTool(id)?.group, (id, target) => applyPlacement(id, target, false)),
    close: remove,
    separateCard(id: WorkspaceToolId) {
      if (!splitCard(id, true)) toast?.("Make the window larger or close a card to split this group.", "info");
    },
    startResearch(tools: readonly WorkspaceToolId[]) {
      if (!layouts.ready || !api.current || customized.current) return false;
      const view = api.current;
      // Only replace the starter or an earlier automatic setup. Preserve extra
      // tools, saved presets, explicit moves and resized splits.
      const starter = view.panels.every(panel => defaultChatTools.has(panel.id as WorkspaceToolId));
      if (!starter && !researchInputs(compactGeometry.current ?? view.toJSON())) return false;
      load(null, { preset: "Research", researchTools: tools, retainConnectionsSection: true });
      customized.current = false;
      store({ immediate: true });
      return true;
    },
    toggle: (id: WorkspaceToolId) => isActive(id) || ((id === "conversations" || isConsoleTool(id)) && isVisible(id))
      ? remove(id) : open(id),
    visited: (id: WorkspaceToolId) => readyTools.current.has(id),
    isOpen: (id: WorkspaceToolId) => Boolean(currentTool(id)), isActive, isVisible,
    setShortcut, moveShortcut, canMoveShortcut: (id: WorkspaceToolId, delta: number) => Boolean(shortcutNeighbor(id, delta)), moveShortcutToRail, railSide, showAll, startDrag, openToolMenu, openCustomize: () => setMenu("customize"),
    applyPlacement, canPlace: (id: WorkspaceToolId, target: DockTarget) => {
      const root = viewport.current;
      const view = api.current;
      return Boolean(root && view &&
        proposeDockPlacement(root, view.toJSON(), id, target));
    },
    groups: api.current?.groups ?? [],
    pinned: (id: WorkspaceToolId) => pins.current.has(id),
    pin(id: WorkspaceToolId) { setShortcut(id, !pins.current.has(id)); },
    resetPosition(id: WorkspaceToolId) {
      if (!applyPlacement(id, { position: workspaceTool(id).position, intent: "default" })) {
        toast?.("There is not enough room for the default position. Resize a card or choose a tab destination.", "info");
      }
    },
    resize(group: string, axis: "width" | "height", delta: number) {
      const target = api.current?.groups.find(candidate => candidate.id === group);
      if (!target) return;
      target.api.setSize({ [axis]: target.api[axis] + delta });
      for (const panel of target.panels) if (isWorkspaceTool(panel.id)) remember(panel.id);
      customized.current = true;
      setAnnouncement(`${Math.round(target.api[axis])} pixels ${axis === "width" ? "wide" : "high"}`);
      store({ immediate: true });
    },
    resizeFinished() {
      if (compactGeometry.current) return;
      for (const panel of api.current?.panels ?? []) if (isWorkspaceTool(panel.id)) remember(panel.id);
      customized.current = true;
      store({ immediate: true });
    },
  };
}

// Older layouts could place both destinations independently. Keep the
// active group's position, and retain the other destination as a subview.
function preventClick() {
  const stop = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  window.addEventListener("click", stop, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", stop, true), 0);
}

// A closed split loses its Dockview group. Remember a surviving neighbor so
// reopening a lower side card does not turn it into a full-width bottom row.
function reopenPosition(view: DockviewApi, id: WorkspaceToolId): Placement["reopen"] {
  const group = view.getPanel(id)?.group;
  if (!group) return;
  const index = group.panels.findIndex(panel => panel.id === id);
  const sibling = group.panels[index + 1] ?? group.panels[index - 1];
  if (sibling) return { position: "center", neighbor: sibling.id, index };
  const rect = group.element.getBoundingClientRect();
  const others = view.groups.filter(item => item !== group).map(item => ({
    neighbor: item.activePanel?.id, box: item.element.getBoundingClientRect(),
  }));
  const near = (a: number, b: number) => Math.abs(a - b) <= dockOptions.theme.gap + 1;
  for (const { neighbor, box } of others) {
    if (!neighbor) continue;
    if (near(rect.left, box.left) && near(rect.right, box.right)) {
      if (near(rect.bottom, box.top)) return { position: "top", neighbor };
      if (near(rect.top, box.bottom)) return { position: "bottom", neighbor };
    }
    if (near(rect.top, box.top) && near(rect.bottom, box.bottom)) {
      if (near(rect.right, box.left)) return { position: "left", neighbor };
      if (near(rect.left, box.right)) return { position: "right", neighbor };
    }
  }
  if (!others.length) return;
  if (others.every(({ box }) => box.left >= rect.right)) return { position: "left" };
  if (others.every(({ box }) => box.right <= rect.left)) return { position: "right" };
  if (others.every(({ box }) => box.top >= rect.bottom)) return { position: "top" };
  if (others.every(({ box }) => box.bottom <= rect.top)) return { position: "bottom" };
}

function positionRailSide(position: DockPosition): DockRailSide | undefined {
  return position.endsWith("left") ? "left" : position.endsWith("right") ? "right" : undefined;
}

function panelRailSide(view: DockviewApi, id: WorkspaceToolId): DockRailSide | undefined {
  const panel = view.getPanel(id);
  if (!panel) return undefined;
  const chat = view.getPanel("chat");
  const bounds = panel.group.element.getBoundingClientRect();
  if (chat && chat.group !== panel.group) {
    const anchor = chat.group.element.getBoundingClientRect();
    if (bounds.right <= anchor.left + 1) return "left";
    if (bounds.left >= anchor.right - 1) return "right";
  }
  return undefined;
}

function findDropTarget(root: HTMLElement, view: DockviewApi, event: globalThis.PointerEvent): Pick<Drag, "target" | "insert"> {
  const under = document.elementFromPoint(event.clientX, event.clientY);
  const rail = under?.closest<HTMLElement>("[data-workspace-rail]");
  const side = rail?.dataset.workspaceRail;
  if (side === "left" || side === "right") {
    const shortcut = under?.closest<HTMLElement>("[data-workspace-shortcut]");
    const tool = shortcut?.dataset.workspaceShortcut;
    const rect = shortcut?.getBoundingClientRect();
    return { target: undefined, insert: { side, id: tool && isWorkspaceTool(tool) ? tool : undefined,
      after: rect ? event.clientY >= rect.top + rect.height / 2 : true } };
  }
  const bounds = root.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return { target: undefined, insert: undefined };
  const guide = globalGuideAt(x, y, bounds.width, bounds.height);
  if (guide) return { target: { position: guide }, insert: undefined };
  const tab = under?.closest<HTMLElement>("[data-dock-tab]");
  if (tab) {
    const panel = view.getPanel(tab.dataset.dockTab!);
    if (panel) {
      const rect = tab.getBoundingClientRect();
      return { target: { position: "center", group: panel.group.id,
        index: panel.group.panels.indexOf(panel) + Number(event.clientX > rect.left + rect.width / 2) }, insert: undefined };
    }
  }
  for (const group of view.groups) {
    const rect = group.element.getBoundingClientRect();
    const gx = (event.clientX - rect.left) / rect.width;
    const gy = (event.clientY - rect.top) / rect.height;
    if (gx < 0 || gy < 0 || gx >= 1 || gy >= 1) continue;
    const position = Math.min(gx, 1 - gx) < Math.min(gy, 1 - gy) && Math.min(gx, 1 - gx) < .25
      ? gx < .5 ? "left" : "right"
      : gy < .25 ? "top" : gy > .75 ? "bottom" : "center";
    return { target: { position, group: group.id }, insert: undefined };
  }
  return { target: undefined, insert: undefined };
}

function globalGuideAt(x: number, y: number, width: number, height: number) {
  // Only the visible guide targets and a thin outer rim own workspace drops.
  // Most of every card edge must remain reachable, even in a narrow side column.
  const left = x < 104, right = x > width - 104;
  const top = y < 46, bottom = y > height - 46;
  if (top && left) return "top-left";
  if (top && right) return "top-right";
  if (bottom && left) return "bottom-left";
  if (bottom && right) return "bottom-right";
  if (x < 12 || (left && Math.abs(y - height / 2) < 22)) return "left";
  if (x > width - 12 || (right && Math.abs(y - height / 2) < 22)) return "right";
  if (y < 10 || (top && Math.abs(x - width / 2) < 50)) return "top";
  if (y > height - 10 || (bottom && Math.abs(x - width / 2) < 50)) return "bottom";
  return undefined;
}

function ToolBody({ api }: IDockviewPanelProps) {
  const dock = useWorkspaceDock();
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => slot.current && isWorkspaceTool(api.id) ? dock.mountHost(api.id, slot.current) : undefined, [api.id]);
  return <div ref={slot} className="workspace-dock-slot" />;
}

function ToolTab({ api }: IDockviewPanelHeaderProps) {
  const dock = useWorkspaceDock();
  const id = api.id;
  const tool = isWorkspaceTool(id) ? workspaceTool(id) : undefined;
  if (!tool || !isWorkspaceTool(id)) return null;
  return <div className="workspace-dock-tab" data-dock-tab={id} tabIndex={0}
    onPointerDown={event => { if (!(event.target as HTMLElement).closest("button")) dock.startDrag(event, id, "tab"); }}
    onContextMenu={event => dock.openToolMenu(event, id, api.group.id)}
    onKeyDown={event => {
      dock.openToolMenu(event, id, api.group.id);
      if (event.target !== event.currentTarget || ![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      api.setActive();
    }}>
    <tool.Icon size={14} aria-hidden />
    <span className="catalog-text catalog-text-compact">{tool.label}</span>
  </div>;
}

const ToolScopeLabels = createContext<Partial<Record<WorkspaceToolId, string>>>({});

function ToolHeaderActions({ activePanel, group }: IDockviewHeaderActionsProps) {
  const dock = useWorkspaceDock();
  const scopeLabels = useContext(ToolScopeLabels);
  const id = activePanel?.id;
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = slot.current;
    if (!target || !id || !isWorkspaceTool(id)) return;
    const actions = dock.headerHost(id);
    target.append(actions);
    return () => { if (actions.parentElement === target) actions.remove(); };
  }, [id]);
  if (!id || !isWorkspaceTool(id)) return null;
  const name = workspaceTool(id).label;
  const scopeLabel = scopeLabels[id];
  const maximized = activePanel.api.isMaximized();
  return <div className="workspace-dock-header-actions">
    {scopeLabel && <span className="workspace-dock-scope catalog-text catalog-text-compact" aria-label={scopeLabel}>{scopeLabel}</span>}
    <div ref={slot} className="workspace-dock-header-slot" />
    <button type="button" aria-label={`${name} placement`} title={scopeLabel ? `${name} placement · ${scopeLabel}` : `${name} placement`}
      onClick={event => dock.openToolMenu(event, id, group.id)}><MoreHorizontal size={16} /></button>
    <button type="button" aria-label={maximized ? `Restore ${name} layout` : `Maximize ${name}`}
      title={maximized ? `Restore ${name} layout` : `Maximize ${name}`} onClick={() => dock.toggleFocus(id)}>
      {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
    </button>
    <button type="button" aria-label={`Close ${name} panel`} title={`Close ${name}`}
      onClick={() => dock.close(id)}><X size={16} aria-hidden /></button>
  </div>;
}

function EmptyDock() {
  const dock = useWorkspaceDock();
  return <div className="workspace-dock-empty">
    <button type="button" onClick={() => { dock.reveal("chat"); dock.onNewChat(); }}>New chat</button>
    <WorkspaceCommandMenu label="Open tool" showLabel searchable
      actions={dock.tools.map(id => ({ id, label: workspaceTool(id).label, action: () => dock.open(id) }))} />
  </div>;
}

const components = { tool: ToolBody };
const tabComponents = { tool: ToolTab };

export function WorkspaceDockGrid({ scopeLabels }: { scopeLabels: Partial<Record<WorkspaceToolId, string>> }) {
  const dock = useWorkspaceDock();
  return <ToolScopeLabels.Provider value={scopeLabels}><div className="workspace-dock-grid" ref={dock.viewport}
    onPointerDownCapture={event => {
      const target = event.target as HTMLElement;
      if (!target.closest(".dv-sash")) {
        if (!target.closest("button, [data-dock-tab]") && target.closest(".dv-tabs-and-actions-container")) {
          const view = target.closest(".dv-groupview");
          const id = dock.groups.find(group => group.element === view)?.activePanel?.id;
          if (id && isWorkspaceTool(id)) dock.startDrag(event, id, "tab");
        }
        return;
      }
      const end = () => { window.removeEventListener("pointercancel", end); window.removeEventListener("pointerup", end); dock.resizeFinished(); };
      window.addEventListener("pointerup", end, { once: true });
      window.addEventListener("pointercancel", end, { once: true });
    }}>
    <DockviewReact {...dockOptions} components={components} tabComponents={tabComponents}
      watermarkComponent={EmptyDock} rightHeaderActionsComponent={ToolHeaderActions}
      onReady={event => dock.connect(event.api)} />
    <div hidden ref={dock.parking} />
    {dock.drag && !dock.drag.insert ? <div className="workspace-drop-guides" aria-hidden="true">
      {dockPositions.map(([position, label]) => <span key={position} data-position={position}
        data-selected={!dock.drag?.target?.group && dock.drag?.target?.position === position || undefined}>{position === "left" || position === "right" ? label + " column" : label}</span>)}
      {dock.drag.target && !dock.drag.preview ? <div className="workspace-drop-unavailable">Cannot fit here. Drop in a card center to add a tab.</div> : null}
      {dock.drag.preview && dock.drag.target ? <div className="workspace-drop-preview" style={{
        left: dock.drag.preview.rect.x, top: dock.drag.preview.rect.y,
        width: dock.drag.preview.rect.width, height: dock.drag.preview.rect.height,
      }}><strong>{dock.destination(dock.drag.target)}</strong></div> : null}
    </div> : null}
    {dock.drag?.insert ? <RailInsertion {...dock.drag.insert} /> : null}
    <DockKeyboardDividers />
    <DockContextMenu />
    <span className="workspace-dock-announcer" role="status">{dock.announcement}</span>
  </div></ToolScopeLabels.Provider>;
}

export function WorkspaceDockBody({ tool, children, retain = false }: { tool: WorkspaceToolId; children: ReactNode; retain?: boolean }) {
  const dock = useWorkspaceDock();
  if (!retain && !dock.visited(tool)) return null;
  return createPortal(
    <WorkspaceDockHeaderContext.Provider value={dock.headerHost(tool)}>{children}</WorkspaceDockHeaderContext.Provider>,
    dock.host(tool),
  );
}
