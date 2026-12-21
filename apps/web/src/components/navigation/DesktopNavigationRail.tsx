import { openTask, useTeamTasks } from "../team-chat/TeamTasks";
import { useRef } from "react";
import { CircleAlert, Plug } from "../icons";
import { useConnectionStatus } from "../../hooks/useConnectionStatus";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import { useInboxActionCount } from "../human-review/InboxControl";
import { DesktopToolsMenu, relatedToolAttention } from "./DesktopToolsMenu";
import type { DockRailSide } from "../workspace/dock/layout-record";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { isConsoleTool, workspaceTool, type WorkspaceToolId } from "../workspace/dock/workspace-tools";
import { arrangementRailTools } from "../workspace/dock/rail-arrangements";
import { PlanUsageControl } from "./PlanUsageControl";
import type { ConnectionsSection } from "../app-shell/WorkspaceConnections";
import type { SidebarProps } from "../sidebar/Sidebar.types";
import "../../styles/navigation/desktop-navigation.css";

export function DesktopNavigationRail({ sidebar, side = "left", connectionsOpen, onOpenConnections }: {
  sidebar: SidebarProps;
  side?: DockRailSide;
  connectionsOpen?: boolean;
  onOpenConnections?(section?: ConnectionsSection): void;
}) {
  const dock = useWorkspaceDock();
  const connectionStatus = useConnectionStatus(side === "left" ? sidebar.connection : null);
  const actorId = sidebar.account?.profile?.id;
  const scope = sidebar.resourceWorkspaceId;
  const inboxShortcut = dock.tools.includes("inbox") && dock.railSide("inbox") === side && (dock.pinned("inbox") || dock.isOpen("inbox"));
  const count = useInboxActionCount(sidebar.connection && scope && actorId && inboxShortcut
    ? { connection: sidebar.connection, scope, actorId, location: "hosted" } : null, !dock.isVisible("inbox"));
  const tasks = useTeamTasks();
  const board = tasks?.board;
  const openAssignments = board?.tasks.filter(t => t.assigneeId === board.userId && openTask(t)).length ?? 0;
  const hint = useRef<HTMLDivElement>(null);
  // Open tools always show; pinned shortcuts show when the current arrangement is for that kind of work.
  const arrangementTools = arrangementRailTools[dock.arrangement()];
  const showReviews = dock.arrangement() === "Chat" && (!tasks || !!count);
  const railTools = dock.tools.filter(id => dock.railSide(id) === side &&
    (dock.isOpen(id) || (dock.pinned(id) && (arrangementTools.has(id) || isConsoleTool(id) || (id === "inbox" && showReviews)))));
  const utilities = railTools.filter(id => id === "terminal" || id === "logs");
  const shortcuts = railTools.filter(id => id !== "terminal" && id !== "logs");
  const pinned = shortcuts.filter(dock.pinned);
  const temporary = shortcuts.filter(id => !dock.pinned(id));
  function showHint(button: HTMLElement, text: string) {
    const node = hint.current;
    if (!node) return;
    const bounds = button.getBoundingClientRect();
    node.style.left = side === "left" ? bounds.right + 8 + "px" : "auto";
    node.style.right = side === "right" ? window.innerWidth - bounds.left + 8 + "px" : "auto";
    node.style.top = bounds.top + bounds.height / 2 + "px";
    node.textContent = text;
    if (!node.matches(":popover-open")) node.showPopover();
  }
  function hideHint() { hint.current?.hidePopover(); }
  function shortcut(id: WorkspaceToolId) {
    const { label, Icon } = workspaceTool(id);
    const attention = relatedToolAttention(id, dock.isVisible(id), sidebar.relatedWorkspaceTools);
    const badge = id === "inbox" ? (count ?? 0) : id === "team" ? openAssignments : 0;
    const reason = [id === "inbox" && count ? `${count} review actions` : null,
      id === "team" && openAssignments ? `${openAssignments} open tasks` : null, attention].filter(Boolean).join(". ");
    const description = [label, reason].filter(Boolean).join(". ");
    return <button key={id} type="button" className="desktop-rail-destination"
      data-workspace-shortcut={id} data-pinned={dock.pinned(id) || undefined}
      aria-label={label} aria-description={reason || undefined} aria-pressed={dock.isOpen(id)}
      data-active={dock.isActive(id) || undefined}
      onMouseEnter={event => { if (!event.buttons) showHint(event.currentTarget, description); }}
      onMouseLeave={hideHint} onBlur={hideHint}
      onFocus={event => { if (event.currentTarget.matches(":focus-visible")) showHint(event.currentTarget, description); }}
      onPointerDown={event => { hideHint(); if (event.button === 0) dock.startDrag(event, id, "rail"); }}
      onContextMenu={event => { event.preventDefault(); hideHint(); dock.openToolMenu(event, id); }}
      onKeyDown={event => {
        if (event.key === "Escape") hideHint();
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          hideHint();
          dock.openToolMenu(event, id);
        } else if (event.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
          event.preventDefault();
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") dock.moveShortcutToRail(id, event.key === "ArrowLeft" ? "left" : "right");
          else dock.moveShortcut(id, event.key === "ArrowUp" ? -1 : 1);
        }
      }}
      onClick={() => { hideHint(); dock.toggle(id); }}>
      <span className="desktop-rail-destination-icon">
        <Icon size={20} aria-hidden />
        {attention ? <span className="desktop-rail-context-dot" aria-hidden /> : null}
        {badge ? <span className="desktop-rail-inbox-count" aria-hidden>{badge > 99 ? "99+" : badge}</span> : null}
      </span>
    </button>;
  }
  return <nav className="desktop-navigation-rail" aria-label={side === "left" ? "Left tools rail" : "Right tools rail"} data-workspace-rail={side}>
    {side === "left" && <span className="workspace-title-brand workspace-rail-brand"><img src={OPENPOND_ICON_URL} alt="OpenPond" /></span>}
    <div className="desktop-rail-destinations" onScroll={hideHint}>
      {pinned.length > 0 && <div className="desktop-rail-section" role="group" aria-label="Pinned tools">{pinned.map(shortcut)}</div>}
      {Boolean(pinned.length && temporary.length) && <hr className="desktop-rail-divider" />}
      {temporary.length > 0 && <div className="desktop-rail-section" role="group" aria-label="Open tools">{temporary.map(shortcut)}</div>}
      {side === "left" && <DesktopToolsMenu label="Tools" triggerClassName="desktop-rail-button" related={sidebar.relatedWorkspaceTools} />}
    </div>
    {utilities.length > 0 && <div className="desktop-rail-utilities" role="group" aria-label="Console tools">
      {utilities.map(shortcut)}
    </div>}
    <div ref={hint} popover="manual" className="workspace-rail-hint" aria-hidden />
    {side === "left" && <div className="desktop-rail-account">
      <button type="button" className="desktop-rail-button" aria-label="Connections" aria-haspopup="dialog"
        aria-expanded={connectionsOpen} data-rail-tooltip="Connections" data-connections-trigger
        disabled={!onOpenConnections} onClick={() => onOpenConnections?.()}>
        <Plug size={18} aria-hidden />
      </button>
      {connectionStatus.error ? <button type="button" className="desktop-rail-button desktop-connection-error"
        aria-label="OpenPond connection interrupted" aria-description={connectionStatus.error}
        data-rail-tooltip={connectionStatus.error}
        onClick={() => void navigateDesktopRoute({ kind: "settings", section: "diagnostics" })}>
        <CircleAlert size={18} />
      </button> : null}
      <PlanUsageControl connection={sidebar.connection} onOpenProviders={() => void navigateDesktopRoute({ kind: "settings", section: "providers" })} />
    </div>}
  </nav>;
}
