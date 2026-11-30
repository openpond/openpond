import type { PonderDesktopHandoffPresentation, Session } from "@openpond/contracts";
import { isSidebarTaskPinned } from "./sidebar-task-list";

export type SidebarWorkflowRow = {
  group: PonderDesktopHandoffPresentation;
  members: Session[];
  sessions: Session[];
  pinned: boolean;
  archived: boolean;
};

/** Actions use the entire workflow, even when a list filter hides some members. */
export function sidebarWorkflowRows(
  groups: readonly PonderDesktopHandoffPresentation[],
  sessions: readonly Session[],
  visibleSessions: readonly Session[],
): SidebarWorkflowRow[] {
  const byId = new Map(sessions.map(session => [session.id, session]));
  const visibleIds = new Set(visibleSessions.map(session => session.id));
  return groups.flatMap(group => {
    const ids = new Set([group.prerequisite.sessionId, group.successor.sessionId, group.workflow?.preparationSessionId]);
    const members = [...ids].flatMap(id => id && byId.has(id) ? [byId.get(id)!] : []);
    const active = members.filter(session => !session.archived && !session.hiddenFromDefaultSidebar);
    const pinned = active.length > 0 && active.every(isSidebarTaskPinned);
    const children = members.filter(session => visibleIds.has(session.id) && (pinned || !isSidebarTaskPinned(session)));
    return children.length ? [{ group, members, sessions: children, pinned, archived: members.every(session => session.archived) }] : [];
  });
}
