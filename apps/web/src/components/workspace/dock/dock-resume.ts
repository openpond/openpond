import { MODELS_PAGES, modelsLocation, type ModelsPage, type ModelsRoute } from "../../labs/models-route";
import { toolForModelRoute, type WorkspaceToolId } from "./workspace-tools";

const opaqueId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_.:@-]{1,160}$/.test(value) && !(value in Object.prototype);
const defaultCollections = new Set(["default", "results", "series", "formats", "batches", "comparisons", "scorers", "combined"]);
const knownTab = /^[a-z][a-z-]{0,32}$/;

export function modelResumeReference(route: ModelsRoute): Record<string, string> {
  if (route.page !== "serving" && !opaqueId(route.resourceId) && !opaqueId(route.modelId)) return {};
  if (!defaultCollections.has(route.collection)) return {};
  const record: Record<string, string> = { page: route.page, collection: route.collection };
  if (route.area) record.area = route.area;
  if (opaqueId(route.modelId)) record.modelId = route.modelId;
  if (opaqueId(route.resourceId)) record.resourceId = route.resourceId;
  if (route.detailTab && knownTab.test(route.detailTab)) record.detailTab = route.detailTab;
  if (Number.isSafeInteger(route.revision) && route.revision! >= 0) record.revision = String(route.revision);
  if (opaqueId(route.contentHash)) record.contentHash = route.contentHash;
  if (route.datasetKind) record.datasetKind = route.datasetKind;
  if (route.executionKind) record.executionKind = route.executionKind;
  if (route.executionLocation) record.executionLocation = route.executionLocation;
  if (opaqueId(route.passId)) record.passId = route.passId;
  if (opaqueId(route.caseKey)) record.caseKey = route.caseKey;
  return record;
}

// The panel still loads the exact target under the current account and
// workspace. On permission loss the existing detail owner shows unavailability.
export function restoreModelRoute(tool: WorkspaceToolId, references: Record<string, string>): ModelsRoute | null {
  const field = (name: string) => references[tool + "." + name];
  const page = field("page") as ModelsPage;
  const collection = field("collection") as ModelsRoute["collection"];
  const modelId = opaqueId(field("modelId")) ? field("modelId")! : null;
  const resourceId = opaqueId(field("resourceId")) ? field("resourceId")! : null;
  if (!MODELS_PAGES.includes(page) || !defaultCollections.has(collection) || (page !== "serving" && !modelId && !resourceId)) return null;
  const revision = Number(field("revision"));
  const detailTab = field("detailTab");
  const route = modelsLocation(page, modelId, {
    collection, area: field("area") === "console" ? "console" : undefined, resourceId,
    detailTab: detailTab && knownTab.test(detailTab) ? detailTab : null,
    revision: Number.isSafeInteger(revision) && revision >= 0 ? revision : undefined,
    contentHash: opaqueId(field("contentHash")) ? field("contentHash") : undefined,
    datasetKind: field("datasetKind") === "release" ? "release" : undefined,
    executionKind: field("executionKind") === "recorded_evidence" ? "recorded_evidence" : undefined,
    executionLocation: field("executionLocation") === "local" ? "local" : field("executionLocation") === "hosted" ? "hosted" : undefined,
    passId: opaqueId(field("passId")) ? field("passId") : null,
    caseKey: opaqueId(field("caseKey")) ? field("caseKey") : null,
  });
  return toolForModelRoute(route) === tool ? route : null;
}

export function chatResumeReference(id: unknown): Record<string, string> {
  return opaqueId(id) ? { session: id } : {};
}
