import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type Dispatch } from "react";
import {
  appReducer,
  createAppSetters,
  initialAppState,
  type AppAction,
} from "../app/app-state";
import { createComposerDraftStore, type ComposerDraftStore } from "../lib/composer-draft-store";
import { parseComposerDrafts, restoreDesktopUpdateDrafts, saveDesktopUpdateDrafts, serializeComposerDrafts } from "../lib/desktop-update-drafts";

type NativeDrafts = NonNullable<NonNullable<Window["openpond"]>["composerDrafts"]>;
type ReportDraftFailure = (retry: () => void, error?: unknown) => void;
class DraftConflict extends Error {}

function bindNativeDrafts(native: NativeDrafts, scope: string, store: ComposerDraftStore, reportFailure: ReportDraftFailure) {
  let revision: number | null = null;
  let saved: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;

  function restore() {
    const row = native.read(scope);
    const drafts = row === null ? {} : parseComposerDrafts(row.value);
    if (drafts === null) throw new Error("Could not restore unsent drafts.");
    revision = row?.revision ?? null;
    saved = serializeComposerDrafts(drafts);
    store.restoreDrafts({ ...drafts, ...store.getDrafts() });
  }
  function save() {
    clearTimeout(timer);
    let value = serializeComposerDrafts(store.getDrafts());
    if (saved === undefined) {
      if (value === "{}") return;
      restore();
      value = serializeComposerDrafts(store.getDrafts());
    }
    if (value === saved) return;
    const next = native.save(scope, revision, value);
    if (next === null) throw new DraftConflict();
    revision = next;
    saved = value;
  }

  return {
    store, restore, save,
    start() {
      unsubscribe ??= store.subscribe(() => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try { save(); } catch (error) { reportFailure(save, error); }
        }, 500);
      });
    },
    stop() {
      clearTimeout(timer);
      unsubscribe?.();
      unsubscribe = undefined;
    },
  };
}

export function useAppState() {
  const [state, rawDispatch] = useReducer(
    appReducer,
    initialAppState
  );
  const [nativeDrafts] = useState(() => globalThis.window?.openpond?.composerDrafts);
  const [composerDraftStore, setComposerDraftStore] = useState(() =>
    createComposerDraftStore(undefined, nativeDrafts ? {} : restoreDesktopUpdateDrafts()));
  const currentComposerDraftStore = useRef(composerDraftStore);
  const activeDraftOwner = useRef<string | null>(null);
  const bindings = useRef(new Map<string, ReturnType<typeof bindNativeDrafts>>());
  const activateDraftStore = useCallback((store: ComposerDraftStore) => {
    currentComposerDraftStore.current = store;
    setComposerDraftStore(store);
  }, []);
  const reportSaveFailure = useCallback<ReportDraftFailure>((retry, error) => rawDispatch({ type: "showToast", toast: {
    id: Date.now(), createdAt: Date.now(), tone: "error",
    message: error instanceof DraftConflict ? "Unsent drafts changed in another window. Your edits remain here."
      : "Unsent drafts could not be saved on this device.",
    dedupeKey: "composer-draft-recovery",
    ...(error instanceof DraftConflict ? {} : { actionLabel: "Retry", onAction: () => { retry(); return true; } }),
  } }), []);
  const { selectedAppId, selectedProjectId, selectedSessionId } = state;
  const selectComposerDraftOwner = useCallback((scope: string | null) => {
    if (!nativeDrafts || scope === activeDraftOwner.current) return;
    const previous = activeDraftOwner.current && bindings.current.get(activeDraftOwner.current);
    if (previous) {
      try { previous.save(); } catch (error) { reportSaveFailure(previous.save, error); }
    }
    activeDraftOwner.current = scope;
    const selection = { selectedAppId, selectedProjectId, selectedSessionId };
    if (scope === null) {
      activateDraftStore(createComposerDraftStore(selection));
      return;
    }
    let binding = bindings.current.get(scope);
    if (binding) {
      binding.store.setSetupPreview(null);
      binding.store.setHostedProjectDraft(null);
      binding.store.applyAppAction({ type: "patch", patch: selection });
    } else {
      binding = bindNativeDrafts(nativeDrafts, scope, createComposerDraftStore(selection), reportSaveFailure);
      bindings.current.set(scope, binding);
      try { binding.restore(); } catch { reportSaveFailure(binding.restore); }
      // Pending submissions retain their originating store across an owner change.
      binding.start();
    }
    activateDraftStore(binding.store);
  }, [activateDraftStore, nativeDrafts, reportSaveFailure, selectedAppId, selectedProjectId, selectedSessionId]);

  useEffect(() => {
    if (nativeDrafts) {
      const ownedDrafts = bindings.current;
      const saveBeforeExit = (event: Event) => {
        for (const binding of ownedDrafts.values()) {
          try { binding.save(); }
          catch (error) { reportSaveFailure(binding.save, error); event.preventDefault(); }
        }
      };
      for (const binding of ownedDrafts.values()) binding.start();
      window.addEventListener("openpond:before-update", saveBeforeExit);
      window.addEventListener("beforeunload", saveBeforeExit);
      window.addEventListener("pagehide", saveBeforeExit);
      return () => {
        for (const binding of ownedDrafts.values()) binding.stop();
        window.removeEventListener("openpond:before-update", saveBeforeExit);
        window.removeEventListener("beforeunload", saveBeforeExit);
        window.removeEventListener("pagehide", saveBeforeExit);
      };
    }
  }, [nativeDrafts, reportSaveFailure]);

  useEffect(() => {
    if (nativeDrafts) return;
    const persistDrafts = () => saveDesktopUpdateDrafts(composerDraftStore.getDrafts());
    const saveBeforeExit = (event: Event) => {
      try { persistDrafts(); }
      catch { reportSaveFailure(persistDrafts); event.preventDefault(); }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = composerDraftStore.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try { persistDrafts(); }
        catch { reportSaveFailure(persistDrafts); }
      }, 500);
    });
    window.addEventListener("openpond:before-update", saveBeforeExit);
    window.addEventListener("beforeunload", saveBeforeExit);
    window.addEventListener("pagehide", saveBeforeExit);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("openpond:before-update", saveBeforeExit);
      window.removeEventListener("beforeunload", saveBeforeExit);
      window.removeEventListener("pagehide", saveBeforeExit);
    };
  }, [composerDraftStore, nativeDrafts, reportSaveFailure]);
  const dispatch = useCallback<Dispatch<AppAction>>((action) => {
    currentComposerDraftStore.current.applyAppAction(action);
    rawDispatch(action);
  }, []);
  // Switching draft owners changes only setPrompt. Recreating the selection
  // setters here also restarts bootstrap and reconnects the runtime stream.
  const appSetters = useMemo(() => createAppSetters(dispatch), [dispatch]);
  const setters = useMemo(
    () => ({ ...appSetters, setPrompt: composerDraftStore.set }),
    [composerDraftStore, appSetters],
  );
  return { composerDraftStore, dispatch, selectComposerDraftOwner, setters, state };
}
