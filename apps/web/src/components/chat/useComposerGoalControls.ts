import { useState } from "react";
import type { ClientConnection } from "../../api";
import { sessionApi } from "../../api/session-api";
import type { ShowAppToast } from "../../app/app-state";
import type { GoalRuntimeStatus } from "../../lib/goal-runtime";

export function useComposerGoalControls({ goal, connection, sessionId, pause, stop, showToast }: {
  goal: GoalRuntimeStatus | null;
  connection: ClientConnection | null;
  sessionId: string | null;
  pause?: () => Promise<boolean | void> | boolean | void;
  stop: () => Promise<boolean | void> | boolean | void;
  showToast: ShowAppToast;
}) {
  const [host, setHost] = useState<HTMLSpanElement | null>(null);
  const active = goal?.tone === "active";
  async function stopCurrentTurn() {
    if (active && pause) return pause();
    if (active && connection && sessionId) {
      try {
        await sessionApi.patchGoal(connection, sessionId, { expectedObjective: goal.objective, status: "paused" });
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error), "error");
        return false;
      }
    }
    return stop();
  }
  return { host, setHost, active, stopCurrentTurn };
}
