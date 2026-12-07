import type { ClientConnection } from "../api";

export const DEFAULT_DIFF_PANEL_WIDTH = 560;
const MIN_DIFF_PANEL_WIDTH = 320;
const MAX_DIFF_PANEL_WIDTH = 2400;
const MIN_CHAT_WIDTH_WITH_RIGHT_PANEL = 440;

export function clampDiffPanelWidth(value: number): number {
  const viewportMax =
    typeof window === "undefined"
      ? MAX_DIFF_PANEL_WIDTH
      : Math.min(
          MAX_DIFF_PANEL_WIDTH,
          Math.max(MIN_DIFF_PANEL_WIDTH, window.innerWidth - MIN_CHAT_WIDTH_WITH_RIGHT_PANEL),
        );
  return Math.min(viewportMax, Math.max(MIN_DIFF_PANEL_WIDTH, Math.round(value)));
}

export function isSameConnection(left: ClientConnection | null, right: ClientConnection): boolean {
  return Boolean(left && left.serverUrl === right.serverUrl && left.token === right.token && left.platform === right.platform);
}
