import { createContext } from "react";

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
} | null>(null);
