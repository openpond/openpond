import { createContext } from "react";
import type { WorkspaceDatasetIdentity } from "./workspace-relations";

export type ResearchRevisionPin = Omit<WorkspaceDatasetIdentity, "location">;

export function matchesResearchRevision(pins: readonly ResearchRevisionPin[], id: string, revision: number | null, contentHash?: string) {
  return Boolean(contentHash && pins.some(pin => pin.id === id && pin.revision === revision && pin.contentHash === contentHash));
}

export type BenchmarkResultsFocus = {
  id: string;
  name: string;
  location: "local" | "hosted" | "retained" | "local-run";
};

export type LocalHistoryFocus = BenchmarkResultsFocus & { location: "retained" | "local-run" };

export const ResearchResultsFocus = createContext<{
  model: { ids: readonly string[]; name: string } | null;
  benchmark: BenchmarkResultsFocus | null;
  localHistoryBenchmark: LocalHistoryFocus | null;
  selectLocalHistoryBenchmark: (focus: LocalHistoryFocus | null) => void;
  reportBenchmarkName: (id: string, name: string) => void;
  clearModel: () => void;
  clearBenchmark: () => void;
  datasetPins: readonly ResearchRevisionPin[];
  graderPins: readonly ResearchRevisionPin[];
  filterDatasets: boolean;
  filterGraders: boolean;
  filterResults: boolean;
  filterModels: boolean;
  resultsModel: { ids: readonly string[]; name: string } | null;
  resultsBenchmark: BenchmarkResultsFocus | null;
} | null>(null);
