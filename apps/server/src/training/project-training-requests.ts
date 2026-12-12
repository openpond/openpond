import { ProjectMembershipOriginSchema } from "@openpond/contracts";
import type { SqliteStore } from "../store/store.js";
import { parseTrainingCards } from "./chat-training-watch-state.js";

export type ProjectTrainingRequestScope = { projectId: string; teamId: string; actorId: string; apiBaseUrl: string };

export async function readProjectTrainingRequestIds(store: Pick<SqliteStore, "readChatTrainingCardMetadata">,
  scope: ProjectTrainingRequestScope) {
  const apiOrigin = new URL(scope.apiBaseUrl).origin;
  // Read both pieces of evidence from the same session snapshot. Do not
  // hydrate a complete chat and its runtime summary for each pending card.
  const cards = (await store.readChatTrainingCardMetadata()).flatMap(row => {
    const origin = row.projectOrigin && ProjectMembershipOriginSchema.safeParse(JSON.parse(row.projectOrigin)).data;
    if (!origin || origin.projectKey !== `training:${scope.projectId}` || origin.scope.teamId !== scope.teamId ||
        origin.scope.actorId !== scope.actorId || origin.scope.apiBaseUrl !== scope.apiBaseUrl) return [];
    return parseTrainingCards(JSON.parse(row.cards)).filter(card =>
      card.kind === "hosted-operation" && card.active && !card.jobId && card.sessionId === row.id &&
      card.owner.teamId === scope.teamId && card.owner.actorId === scope.actorId && card.apiOrigin === apiOrigin);
  });
  return [...new Set(cards.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(card => card.targetId))].slice(0, 30);
}
