import { ProjectMembershipOriginSchema } from "@openpond/contracts";
import type { SqliteStore } from "../store/store.js";
import { parseTrainingCards } from "./chat-training-watch-state.js";

export type ProjectTrainingRequestScope = { projectId: string; teamId: string; actorId: string; apiBaseUrl: string };

export async function readProjectTrainingRequestIds(store: Pick<SqliteStore, "readChatTrainingCardMetadata" | "getSession">,
  scope: ProjectTrainingRequestScope) {
  const apiOrigin = new URL(scope.apiBaseUrl).origin;
  const cards = (await store.readChatTrainingCardMetadata()).flatMap(row => parseTrainingCards(JSON.parse(row.cards))
    .filter(card => card.kind === "hosted-operation" && card.active && !card.jobId && card.sessionId === row.id &&
      card.owner.teamId === scope.teamId && card.owner.actorId === scope.actorId && card.apiOrigin === apiOrigin));
  const sessions = await Promise.all([...new Set(cards.map(card => card.sessionId))].map(id => store.getSession(id)));
  const linked = new Set(sessions.flatMap(session => {
    const origin = ProjectMembershipOriginSchema.safeParse(session?.metadata?.desktopProjectOrigin).data;
    return session && origin?.projectKey === `training:${scope.projectId}` && origin.scope.teamId === scope.teamId &&
      origin.scope.actorId === scope.actorId && origin.scope.apiBaseUrl === scope.apiBaseUrl ? [session.id] : [];
  }));
  return [...new Set(cards.filter(card => linked.has(card.sessionId)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map(card => card.targetId))].slice(0, 30);
}
