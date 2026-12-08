import { useContext } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { useRunEvidenceTooltip } from "../training/useRunEvidenceTooltip";
import { WorkspaceDockHeaderContext } from "../workspace/dock/workspace-dock-context";
import { toolForModelRoute, workspaceTool } from "../workspace/dock/workspace-tools";
import { modelsLocation, navigateModelsRoute, type ModelsRoute } from "./lab-primary-tab-state";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { ResultsHistoryMemory } from "./workspace/results-history-memory";

export function ResearchCardBackButton({ label, onBack }: { label: string; onBack: () => void }) {
  const header = useContext(WorkspaceDockHeaderContext);
  const tooltip = useRunEvidenceTooltip(label);
  const button = <><button className="research-card-back" type="button" aria-label={label} {...tooltip.triggerProps} onClick={onBack}>
    <ArrowLeft size={16} aria-hidden />
    {!header && label}
  </button>{tooltip.tooltip}</>;
  return header ? createPortal(button, header) : button;
}

export function ResearchCardClear({ fromChat, onClear }: { fromChat: boolean; onClear: () => void }) {
  const header = useContext(WorkspaceDockHeaderContext);
  const label = fromChat ? "Clear context opened from chat" : "Clear research context";
  const tooltip = useRunEvidenceTooltip(label);
  if (!header) return null;
  return createPortal(<>
    <button type="button" className="research-context-clear" data-from-chat={fromChat || undefined}
      onClick={onClear} aria-label={label} {...tooltip.triggerProps}>
      {fromChat && <MessageCircle size={13} aria-hidden />}<span>Clear</span>
    </button>
    {tooltip.tooltip}
  </>, header);
}

export function ResearchCardBack({ route }: { route: ModelsRoute }) {
  const scope = useProjectLearningScope();
  const results = useContext(ResultsHistoryMemory);
  const toolId = toolForModelRoute(route);
  const tool = workspaceTool(toolId);
  if (tool.route?.kind !== "models") return null;
  const root = tool.route.route;
  if (route.page === root.page && !route.resourceId && !route.modelId &&
      !route.benchmarkId && !route.sourceId && route.collection === root.collection) return null;
  const modelOverview = route.modelId && (route.page === "models" && route.detailTab || route.page === "versions");
  const series = route.page === "runs" && route.collection === "series" && route.resourceId;
  const seriesEntry = series && route.detailTab;
  const modelVersion = route.modelId && route.page === "versions" && route.resourceId;
  const target = series ? { ...route, resourceId: seriesEntry ? route.resourceId : null, detailTab: null }
    : modelVersion ? modelsLocation("versions", route.modelId) : modelOverview ? modelsLocation("models", route.modelId) : root;
  const label = seriesEntry ? "Back to comparison series" : series ? "Back to saved comparisons"
    : modelVersion ? "Back to versions" : modelOverview ? "Back to model overview" : `Back to ${tool.label}`;
  const jobId = route.page === "runs" && route.resourceId?.startsWith("hosted-run:") ? route.resourceId.slice(11) : null;
  const fromDeviceHistory = jobId && scope.deviceTrainingRunProject(jobId);
  const projectId = fromDeviceHistory && scope.projectKey?.startsWith("training:") ? scope.projectKey.slice(9) : route.projectId;
  return <ResearchCardBackButton label={label} onBack={async () => {
    const opened = await navigateModelsRoute({ ...target, area: route.area, projectId, query: route.query,
      after: route.after, sort: route.sort });
    if (opened && results && target === root && toolId === "results") {
      results.setSelection(previous => ({ ...previous, key: null }));
    }
  }} />;
}
