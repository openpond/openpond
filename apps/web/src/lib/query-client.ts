import { QueryClient } from "@tanstack/react-query";

export function createWorkspaceQueryClient() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, gcTime: 15 * 60_000, retry: 1, refetchOnWindowFocus: false } } });
  // Evidence pages and logs can retain entire runs. Keep a short back-navigation
  // window without changing the lifetime of drafts or account preferences.
  for (const family of ["evaluation-workspace", "local-experiments", "unified-experiments",
    "results-live-history", "experiment-feedback-summary", "research-dataset-graders", "workspace-log", "hosted-training-result", "project-resource-catalog"]) {
    client.setQueryDefaults([family], { gcTime: 60_000 });
  }
  return client;
}
