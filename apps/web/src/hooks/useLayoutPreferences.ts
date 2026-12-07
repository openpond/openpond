import { useCallback, useEffect, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from "react";
import type { BootstrapPayload } from "@openpond/contracts";
import { api, type ClientConnection, type PreferencesPayload } from "../api";
import { normalizePreferences } from "../lib/app-models";
import { DEFAULT_DIFF_PANEL_WIDTH, clampDiffPanelWidth } from "../lib/layout";
import { createLayoutPreferenceWriter, type LayoutPreferenceWriter } from "../lib/layout-preference-writer";
import {
  mergeLayoutWidthPreferencePreservingRecentLocal,
  recordLayoutWidthPreferenceChange,
  type LayoutWidthPreferenceChange,
} from "../lib/sidebar-preference-state";

type UseLayoutPreferencesInput = {
  connection: ClientConnection | null;
  preferences: BootstrapPayload["preferences"] | undefined;
  diffPanelExpanded: boolean;
  setBootstrap: Dispatch<SetStateAction<BootstrapPayload | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
};

export function useLayoutPreferences({
  connection,
  preferences,
  diffPanelExpanded,
  setBootstrap,
  setError,
}: UseLayoutPreferencesInput) {
  const diffPanelWidthChangeRef = useRef<LayoutWidthPreferenceChange | null>(null);
  const preferenceWriterRef = useRef<LayoutPreferenceWriter | null>(null);
  const [diffPanelWidth, setDiffPanelWidth] = useState(DEFAULT_DIFF_PANEL_WIDTH);
  const [diffPanelResizing, setDiffPanelResizing] = useState(false);
  useEffect(() => {
    if (diffPanelResizing) return;
    const incoming = clampDiffPanelWidth(normalizePreferences(preferences).diffPanelWidth);
    const next = mergeLayoutWidthPreferencePreservingRecentLocal(incoming, diffPanelWidthChangeRef.current);
    diffPanelWidthChangeRef.current = next.localChange;
    setDiffPanelWidth(next.value);
  }, [diffPanelResizing, preferences]);

  const updatePreferencePayload = useCallback(
    (payload: PreferencesPayload) => {
      setBootstrap((current) => (current ? { ...current, preferences: payload.preferences } : current));
    },
    [setBootstrap]
  );

  useEffect(() => {
    if (!connection) return;
    const writer = createLayoutPreferenceWriter({
      save: patch => api.savePreferences(connection, patch),
      apply: updatePreferencePayload,
      onError: error => setError(error instanceof Error ? error.message : String(error)),
    });
    preferenceWriterRef.current = writer;
    return () => { writer.dispose(); preferenceWriterRef.current = null; };
  }, [connection, setError, updatePreferencePayload]);

  // A restored width can equal an older bootstrap value while another save is
  // pending. Always queue the gesture instead of treating that value as saved.
  const persistDiffPanelWidth = useCallback((width: number) =>
    preferenceWriterRef.current?.write({ diffPanelWidth: width }), []);
  const startDiffPanelResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (diffPanelExpanded || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const handle = event.currentTarget;
      const pointerId = event.pointerId;
      handle.setPointerCapture(pointerId);
      const startX = event.clientX;
      const startWidth = diffPanelWidth;
      let latestWidth = startWidth;
      setDiffPanelResizing(true);

      function onPointerMove(moveEvent: PointerEvent) {
        latestWidth = clampDiffPanelWidth(startWidth - (moveEvent.clientX - startX));
        setDiffPanelWidth(latestWidth);
      }

      function onPointerUp() {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        handle.removeEventListener("lostpointercapture", onPointerUp);
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
        const localChange = recordLayoutWidthPreferenceChange(startWidth, latestWidth);
        if (localChange) diffPanelWidthChangeRef.current = localChange;
        setDiffPanelResizing(false);
        void persistDiffPanelWidth(latestWidth);
      }

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp, { once: true });
      window.addEventListener("pointercancel", onPointerUp, { once: true });
      handle.addEventListener("lostpointercapture", onPointerUp, { once: true });
    },
    [diffPanelExpanded, diffPanelWidth, persistDiffPanelWidth]
  );

  return {
    diffPanelWidth,
    diffPanelResizing,
    startDiffPanelResize,
  };
}
