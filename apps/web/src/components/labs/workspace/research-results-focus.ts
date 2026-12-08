import { createContext, type Dispatch, type SetStateAction } from "react";
import type { ResultsComparisonSelection } from "./results-history-memory";

export type BenchmarkResultsFocus = {
  id: string;
  name: string;
  location: "local" | "hosted" | "retained";
};

export const ResearchResultsFocus = createContext<{
  model: { ids: readonly string[]; name: string } | null;
  benchmark: BenchmarkResultsFocus | null;
  retainedBenchmark: BenchmarkResultsFocus | null;
  selectRetainedBenchmark: (focus: BenchmarkResultsFocus | null) => void;
  reportBenchmarkName: (id: string, name: string) => void;
  clearModel: () => void;
  clearBenchmark: () => void;
  comparison: ResultsComparisonSelection;
  setComparison: Dispatch<SetStateAction<ResultsComparisonSelection>>;
} | null>(null);
