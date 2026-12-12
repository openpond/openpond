import { useCatalogVisible } from "./catalog-visibility";
import { queryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { verifyExperimentRunDetails, verifyExperimentScoringPass, type ExperimentScoringPass } from "openpond-sdk/experiments";
import type { ConnectedRecordedExecution } from "openpond-sdk/connected-evidence";
import type { ModelsRoute } from "../models-route";
import type { ExperimentEvidence, WorkspaceApi } from "./workspace-api";
const active = (status: string) => ["queued", "running", "cancelling"].includes(status);
type Passes = { items: ExperimentScoringPass[]; nextCursor: string | null };

export function hostedExperimentExecutionQuery(api: WorkspaceApi | null, executionId: string | null, manifestHash?: string) {
  return queryOptions({
    queryKey: ["evaluation-workspace", api?.key, "experiment", executionId, manifestHash],
    queryFn: async ({ signal }) => {
      const run = await verifyExperimentRunDetails(await api!.request("experiment", { id: executionId }, signal));
      if (run.summary.id !== executionId || run.summary.teamId !== api!.teamId)
        throw new Error("The benchmark differs from the selected workspace or execution.");
      if (manifestHash && manifestHash !== run.summary.manifestHash)
        throw new Error("The selected pass's execution pin differs from its retained source.");
      return run;
    },
  });
}

/** Resolve the selected pass's exact owner kind before requesting its source. */
export function useHostedExperimentDetail(api: WorkspaceApi, route: ModelsRoute, options: { enabled?: boolean; passes?: boolean; manifestHash?: string } = {}) {
  const visible = useCatalogVisible();
  const enabled = visible && options.enabled !== false;
  const { passes: includePasses = false, manifestHash } = options;
  const readPasses = includePasses || route.detailTab === "graders";
  const executionId = route.resourceId;
  const selectedPass = useQuery({ subscribed: visible,
    queryKey: ["evaluation-workspace", api.key, "selectedPass", executionId, route.passId, route.executionKind, manifestHash],
    enabled: enabled && Boolean(executionId && route.passId),
    queryFn: async ({ signal }) => {
      const pass = verifyExperimentScoringPass(await api.request("pass", { id: route.passId }, signal));
      if (pass.id !== route.passId || pass.teamId !== api.teamId || pass.request.execution.id !== executionId ||
          (manifestHash && pass.request.execution.contentHash !== manifestHash))
        throw new Error("This scoring pass belongs to another execution.");
      if ((route.executionKind || manifestHash) && pass.request.executionKind !== route.executionKind)
        throw new Error("This scoring pass belongs to a different execution kind.");
      return pass;
    },
    refetchInterval: query => query.state.data && active(query.state.data.status) ? 2_000 : false,
  });
  const recordedKind = route.executionKind === "recorded_evidence" || selectedPass.data?.request.executionKind === "recorded_evidence";
  const execution = useQuery({ subscribed: visible,
    ...hostedExperimentExecutionQuery(api, executionId, manifestHash ?? selectedPass.data?.request.execution.contentHash),
    enabled: enabled && Boolean(executionId && !recordedKind && (!route.passId || selectedPass.isSuccess)),
    refetchInterval: query => query.state.data && active(query.state.data.summary.status) ? 2_000 : false,
  });
  const recorded = useQuery({ subscribed: visible,
    queryKey:["evaluation-workspace",api.key,"recordedExecution",executionId,selectedPass.data?.request.execution.contentHash],
    enabled:enabled&&Boolean(executionId && recordedKind),
    queryFn:async({signal})=>{
      const source=await api.request<ConnectedRecordedExecution>("recordedExecution",{id:executionId},signal);
      if(selectedPass.data && source.manifest.contentHash!==selectedPass.data.request.execution.contentHash)throw new Error("The recorded source differs from this scoring pass's exact manifest.");
      return source;
    },
  });
  const passes = useInfiniteQuery({ subscribed: visible,
    queryKey: ["evaluation-workspace", api.key, "scoringPassPages", executionId, recordedKind, manifestHash],
    enabled: enabled && Boolean(recordedKind ? recorded.data : readPasses && execution.data),
    initialPageParam: undefined as string | undefined, getNextPageParam: (page: Passes) => page.nextCursor ?? undefined,
    queryFn: async ({ signal, pageParam }) => {
      const executionKind = recordedKind ? "recorded_evidence" : undefined;
      const page = await api.request<Passes>("passes", { id: executionId, ...(executionKind ? { executionKind } : {}), ...(pageParam ? { afterId: pageParam } : {}) }, signal);
      if (page.items.some(pass => pass.teamId !== api.teamId || pass.request.execution.id !== executionId ||
          pass.request.executionKind !== executionKind || (manifestHash && pass.request.execution.contentHash !== manifestHash)))
        throw new Error("Scoring pass history belongs to another execution.");
      return page;
    },
    refetchInterval: query => query.state.data?.pages.some(page => page.items.some(pass => active(pass.status))) ? 2_000 : false,
  });
  const passItems = [...new Map([...(passes.data?.pages.flatMap(page => page.items) ?? []), ...(selectedPass.data ? [selectedPass.data] : [])].map(pass => [pass.id, pass])).values()];
  const evidence = useQuery({ subscribed: visible,
    queryKey: ["evaluation-workspace", api.key, "result", executionId, route.passId],
    enabled: enabled && Boolean(route.passId ? selectedPass.data?.resultAvailable && (recordedKind ? recorded.data : execution.data) : execution.data?.summary.resultAvailable),
    queryFn: ({ signal }) => api.request<ExperimentEvidence>(route.passId ? "passResult" : "result", { id: route.passId ?? executionId }, signal),
  });
  async function refresh() {
    if(route.passId)await selectedPass.refetch();
    if(recordedKind)await recorded.refetch();else if(!route.passId||selectedPass.isSuccess)await execution.refetch();
    if(recordedKind?recorded.data:readPasses && execution.data)await passes.refetch();
    if(route.passId?selectedPass.data?.resultAvailable:execution.data?.summary.resultAvailable)await evidence.refetch();
  }
  return { execution, recorded, executionId, passes, passItems, selectedPass, evidence, refresh };
}
