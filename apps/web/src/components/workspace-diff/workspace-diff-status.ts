import type { RuntimeEvent } from "@openpond/contracts";

export function sourceStatusForDiff({
  changedFiles,
  checkpointStatus,
  dirty,
  error,
  loading,
  preservedReadback,
  sandboxMode,
  sourcePending,
}: {
  changedFiles: number;
  checkpointStatus: { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null;
  dirty: boolean;
  error: string | null;
  loading: boolean;
  preservedReadback: boolean;
  sandboxMode: boolean;
  sourcePending: boolean;
}): { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null {
  if (sourcePending) return { label: "sandbox pending", tone: "loading" };
  if (loading) return { label: "refreshing", tone: "loading" };
  if (sandboxMode && preservedReadback && checkpointStatus) return checkpointStatus;
  if (error) return { label: "status unavailable", tone: "error" };
  if (sandboxMode && checkpointStatus?.tone === "error") return checkpointStatus;
  if (sandboxMode && checkpointStatus && !dirty && changedFiles === 0) return checkpointStatus;
  if (dirty || changedFiles > 0) {
    const count = Math.max(1, changedFiles);
    const noun = count === 1 ? "change" : "changes";
    return {
      label: sandboxMode ? `${count} unpreserved ${noun}` : `${count} local ${noun}`,
      tone: "dirty",
    };
  }
  return { label: sandboxMode ? "sandbox clean" : "local clean", tone: "clean" };
}

export function latestSandboxCheckpointStatus(
  runtimeEvents: RuntimeEvent[],
  sandboxId: string | null,
): { label: string; tone: "clean" | "dirty" | "loading" | "error" } | null {
  if (!sandboxId) return null;
  for (let index = runtimeEvents.length - 1; index >= 0; index -= 1) {
    const item = runtimeEvents[index];
    if (item?.name !== "workspace_action_result") continue;
    const data = item.data && typeof item.data === "object" && !Array.isArray(item.data)
      ? item.data as Record<string, unknown>
      : null;
    const preservation = data?.sourcePreservation && typeof data.sourcePreservation === "object" && !Array.isArray(data.sourcePreservation)
      ? data.sourcePreservation as Record<string, unknown>
      : null;
    if (preservation?.attempted !== true) continue;
    if (preservation.sandboxId !== sandboxId) continue;
    if (preservation.ok !== true) return { label: "checkpoint failed", tone: "error" };
    if (preservation.preserved === true) return { label: "checkpoint saved", tone: "clean" };
    return { label: "checkpoint clean", tone: "clean" };
  }
  return null;
}
