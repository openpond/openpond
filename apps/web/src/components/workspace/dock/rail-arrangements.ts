import type { WorkspaceLayout } from "./layout-record";
import type { WorkspaceToolId } from "./workspace-tools";

export type RailArrangement = "Chat" | "Research" | "Develop";

// Starter shortcuts only. Once saved, each arrangement owns its pins.
export const starterPins: Record<RailArrangement, readonly WorkspaceToolId[]> = {
  Chat: ["chat", "conversations", "browser"],
  Research: ["chat", "conversations", "models", "benchmarks", "datasets", "graders", "results"],
  Develop: ["chat", "conversations", "editor", "browser"],
};

// Layouts saved before the switcher have geometry but no preset name.
export function baseArrangement(layout: WorkspaceLayout | null): RailArrangement {
  if (layout?.arrangement) return layout.arrangement;
  const panels = layout?.geometry.panels;
  if (panels?.editor && panels.terminal) return "Develop";
  if (panels?.results && panels.datasets && panels.graders) return "Research";
  return "Chat";
}

// Older snapshots contained the combined starter pins, filtered at display time.
// Keep extra pins like Team when importing these records.
const legacyDefaults = new Set<string>(Object.values(starterPins).flat());
export function importArrangement(layout: WorkspaceLayout): WorkspaceLayout {
  const arrangement = baseArrangement(layout);
  const defaults = new Set<string>(starterPins[arrangement]);
  const pins = layout.pins.filter(id => !legacyDefaults.has(id) || defaults.has(id));
  return { ...layout, arrangement, pins };
}
