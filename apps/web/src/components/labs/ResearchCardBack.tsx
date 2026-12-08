import { useContext } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";
import { WorkspaceDockHeaderContext } from "../workspace/dock/workspace-dock-context";
import { toolForModelRoute, workspaceTool } from "../workspace/dock/workspace-tools";
import { modelsLocation, navigateModelsRoute, type ModelsRoute } from "./lab-primary-tab-state";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";

export function ResearchCardBack({ route }: { route: ModelsRoute }) {
  const header = useContext(WorkspaceDockHeaderContext);
  const scope = useProjectLearningScope();
  const tool = workspaceTool(toolForModelRoute(route));
  if (tool.route?.kind !== "models") return null;
  const root = tool.route.route;
  if (route.page === root.page && !route.resourceId && !route.modelId &&
      !route.benchmarkId && !route.sourceId && route.collection === root.collection) return null;
  const modelOverview = route.modelId && (route.page === "models" && route.detailTab || route.page === "versions");
  const modelSeries = route.modelId && route.page === "runs" && route.collection === "series";
  const modelVersion = route.modelId && route.page === "versions" && route.resourceId;
  const target = modelSeries ? modelsLocation("models", route.modelId, { detailTab: "continual-series" })
    : modelVersion ? modelsLocation("versions", route.modelId) : modelOverview ? modelsLocation("models", route.modelId) : root;
  const label = modelSeries ? "Back to continual series" : modelVersion ? "Back to versions" : modelOverview ? "Back to model overview" : `Back to ${tool.label}`;
  const jobId = route.page === "runs" && route.resourceId?.startsWith("hosted-run:") ? route.resourceId.slice(11) : null;
  const fromDeviceHistory = jobId && scope.deviceTrainingRunProject(jobId);
  const projectId = fromDeviceHistory && scope.projectKey?.startsWith("training:") ? scope.projectKey.slice(9) : route.projectId;
  const button = <button className="research-card-back" type="button" aria-label={label} title={label}
    onClick={() => void navigateModelsRoute({
      ...target, area: route.area, projectId, query: route.query, sort: route.sort,
    })}>
    <ArrowLeft size={16} aria-hidden />
    {!header && label}
  </button>;
  return header ? createPortal(button, header) : button;
}
