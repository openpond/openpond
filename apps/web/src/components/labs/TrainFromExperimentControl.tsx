import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TrainingHandoffContextSchema,
  type TrainingHandoffOrigin,
} from "openpond-sdk/post-training";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useAppToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
export function TrainFromExperimentControl({
  connection,
  teamId,
  actorId,
  executionId,
  passId = null,
  onOpen,
}: {
  connection: ClientConnection;
  teamId: string;
  actorId: string;
  executionId: string;
  passId?: string | null;
  onOpen: (origin: TrainingHandoffOrigin) => void;
}) {
  const toast = useAppToast();
  const scope = JSON.stringify([connectionQueryScope(connection), teamId, actorId, executionId, passId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const handoff = useQuery({
    queryKey: ["benchmark-training-handoff", scope], enabled: false, retry: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ teamId, executionId });
      if (passId) params.set("passId", passId);
      const value = TrainingHandoffContextSchema.parse(await apiFetch(connection, `/v1/training/experiment-handoff?${params}`, { signal }));
      if (value.origin && (value.origin.teamId !== teamId || value.origin.source.executionId !== executionId || value.origin.source.passId !== passId))
        throw new Error("Training setup could not verify this Benchmark result. Reopen the run and try again.");
      return value;
    },
  });
  async function openTraining() {
    const result = await handoff.refetch({ cancelRefetch: false });
    if (currentScope.current !== scope) return;
    if (result.error) toast?.(result.error.message, "error");
    else if (result.data?.available && result.data.origin) onOpen(result.data.origin);
    else toast?.(result.data?.reason ?? "Training setup is unavailable for this Benchmark.", "info");
  }
  return <button type="button" className="training-button secondary" disabled={handoff.isFetching} onClick={() => void openTraining()}>
    {handoff.isFetching ? "Checking training setup…" : "Train from result"}
  </button>;
}
