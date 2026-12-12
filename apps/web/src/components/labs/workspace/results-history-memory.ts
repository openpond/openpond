import { createContext, type SetStateAction } from "react";
import type { ExperimentCollectionRecord } from "./experiment-collection-record";

type WithoutApi<Run> = Run extends ExperimentCollectionRecord ? Omit<Run, "api"> : never;
export type ResultsRunSnapshot = WithoutApi<ExperimentCollectionRecord>;

export type ResultsComparisonSelection = {
  mode: "discover" | "selected";
  retained: string[];
  native: ResultsRunSnapshot[];
  localRuns: string[];
};

export const emptyResultsComparison: ResultsComparisonSelection = { mode: "discover", retained: [], native: [], localRuns: [] };

export function snapshotResultRun({ api: _api, ...row }: ExperimentCollectionRecord): ResultsRunSnapshot {
  return row;
}

export type ResultsHistorySelection = {
  key: string | null;
  tabs: ResultsRunSnapshot[];
  retainedTabs: string[];
  localRunTabs: string[];
  comparisonPanel: string | null;
  baseline: ResultsRunSnapshot | null;
  failed: boolean;
  ascending: boolean;
  kind: string;
  follow: boolean;
};

export const emptyResultsHistorySelection: ResultsHistorySelection = {
  key: null, tabs: [], retainedTabs: [], localRunTabs: [], comparisonPanel: null, baseline: null, failed: false, ascending: false, kind: "all", follow: false,
};

function createResultsHistoryMemory() {
  let selection = emptyResultsHistorySelection;
  let comparison = emptyResultsComparison;
  const listeners = new Set<() => void>();
  return {
    getSelection: () => selection,
    getComparison: () => comparison,
    setComparison(update: SetStateAction<ResultsComparisonSelection>) {
      comparison = typeof update === "function" ? update(comparison) : update;
      for (const listener of listeners) listener();
    },
    setSelection(update: SetStateAction<ResultsHistorySelection>) {
      selection = typeof update === "function" ? update(selection) : update;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    passes: new Map<string, string>(),
    scroll: { top: 0, left: 0, rows: 0 },
    focusTab: null as string | null,
  };
}

const scopeMemory = new Map<string, ReturnType<typeof createResultsHistoryMemory>>();

/** Returning from a detail route may remount the Labs owner. Keep its list state in this window. */
export function resultsHistoryMemory(scope: string) {
  const memory = scopeMemory.get(scope) ?? createResultsHistoryMemory();
  scopeMemory.delete(scope);
  scopeMemory.set(scope, memory);
  if (scopeMemory.size > 32) scopeMemory.delete(scopeMemory.keys().next().value!);
  return memory;
}

export const ResultsHistoryMemory = createContext<ReturnType<typeof createResultsHistoryMemory> | null>(null);
