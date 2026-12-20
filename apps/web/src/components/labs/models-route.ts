export const MODELS_PAGES = ["get-started", "home", "inbox", "models", "datasets", "graders", "experiments", "tasks", "tasksets", "labeling", "rewards", "evaluations", "runs", "versions", "serving"] as const;
export type ModelsPage = (typeof MODELS_PAGES)[number];
export type ModelsCollection = "default" | "results" | "review" | "series" | "drafts" | "new" | "formats" | "batches" | "comparisons" | "scorers" | "combined";
export type ArchitectureLocation = {
  output: string;
  section: string;
  descriptionHash?: string;
};
export interface ModelsRoute {
  architecture?: ArchitectureLocation;
  page: ModelsPage;
  area?: "console";
  modelId: string | null;
  collection: ModelsCollection;
  resourceId: string | null;
  detailTab: string | null;
  query: string;
  after: string | null;
  sourceId?: string | null;
  reviewSource?: { id: string; snapshotHash: string; boundaryId: string; boundaryRevisionHash: string };
  datasetKind?: "release";
  projectId?: string | null;
  executionId?: null;
  passId?: string | null;
  caseKey?: string | null;
  sort?: "id" | "name" | "updated";
  revision?: number;
  contentHash?: string;
  executionLocation?: "local" | "hosted";
  executionKind?: "recorded_evidence";
  benchmarkId?: string;
}

export const MODELS_PAGE_LABELS: Record<ModelsPage, string> = {
  "get-started": "Get started", home: "Overview", inbox: "Reviews", models: "Models", datasets: "Datasets", graders: "Graders", experiments: "Benchmarks", tasks: "Tasks", tasksets: "Tasksets", labeling: "Labeling", rewards: "Rewards", evaluations: "Runs", runs: "Training", versions: "Versions", serving: "Serving",
};
export function isEvaluationInventoryPage(route: Pick<ModelsRoute, "page"> | null): boolean {
  return route?.page === "datasets" || route?.page === "graders" || route?.page === "experiments";
}

export type TrainingProjection = "models" | "full" | { entries: string[] };

function routeTrainingProjection(route: ModelsRoute | null): TrainingProjection | null {
  if (!route || isEvaluationInventoryPage(route) || route.page === "inbox" || route.page === "serving" && !route.modelId) return null;
  if (route.page === "runs" && route.collection !== "default") return "full";
  if (route.page === "runs" || route.page === "versions") {
    if (route.resourceId) {
      return isTrainingExecutionRoute(route.page, route.resourceId) || route.resourceId.startsWith("hosted-version:")
        ? "models" : { entries: [route.resourceId] };
    }
    if (route.page === "versions" && route.modelId) return { entries: [`versions:${route.modelId}`] };
    return "models";
  }
  if (["home", "serving", "get-started", "models"].includes(route.page)) return "models";
  return "full";
}

// The main window and dock share a query when they show the same resources.
export function trainingStateProjection(...routes: (ModelsRoute | null)[]): TrainingProjection | null {
  const projections = routes.map(routeTrainingProjection);
  if (projections.includes("full")) return "full";
  const entries = projections.flatMap(item => item && typeof item === "object" ? item.entries : []);
  if (entries.length) return { entries: [...new Set(entries)].sort() };
  return projections.includes("models") ? "models" : null;
}

export function isBenchmarkCollectionRoute(route: ModelsRoute | null): route is ModelsRoute & {
  page: "experiments";
  collection: "default";
  resourceId: null;
} {
  return route?.page === "experiments" && route.collection === "default" &&
    !route.resourceId && !route.projectId;
}

export function isNativeTrainingResource(id: string | null | undefined): boolean {
  return Boolean(id && ["managed-modification:", "managed-engram:", "managed-decision:", "managed-alphaedit:", "managed-neuron-training:", "managed-weight-space:"].some(prefix => id.startsWith(prefix)));
}

const hostedCatalogPages: readonly ModelsPage[] = ["home", "inbox", "datasets", "graders", "experiments"];
const modelOverviewViews = ["architecture", "learning", "continual-learning", "continual-series", "tool-learning", "saved-modifications", "conversation-serving"];

function isTrainingExecutionRoute(page: ModelsPage, id: string | null): boolean {
  return page === "runs" && (isNativeTrainingResource(id) || Boolean(id?.startsWith("hosted-run:") || id?.startsWith("hosted-policy:")));
}

function supportsProjectSelection(page: ModelsPage): boolean {
  return hostedCatalogPages.includes(page) || ["serving", "models", "versions", "evaluations", "runs", "labeling"].includes(page);
}
const collections: Partial<Record<ModelsPage, readonly ModelsCollection[]>> = {
  experiments: ["drafts", "results"],
  tasks: ["drafts"], tasksets: ["drafts", "formats", "batches"], rewards: ["scorers", "combined"], evaluations: ["results", "review", "comparisons"], runs: ["series", "new"],
};
const detailTabs: Partial<Record<ModelsPage, readonly string[]>> = {
  datasets: ["tasks", "experiments", "graders", "versions"],
  graders: ["overview", "checks", "usage", "versions"],
  experiments: ["tasks", "graders", "versions", "diagnostics", "overview", "cases", "compare", "configuration"],
  tasksets: ["overview", "tasks", "reward", "attempts", "releases"],
  rewards: ["definition", "usage", "evidence"],
  evaluations: ["overview", "comparison", "activity"],
  runs: ["diagnostics", "details", "metrics", "evaluation", "rollouts", "activity", "artifacts"],
  versions: ["overview", "metrics", "evaluation", "rollouts", "activity", "artifacts"],
};

function hasBenchmarkTasksRoute(route: Pick<ModelsRoute, "page" | "collection" | "resourceId" | "detailTab" | "executionKind" | "benchmarkId">): boolean {
  if (route.page === "experiments" && route.collection === "results" && route.benchmarkId) return true;
  return route.page === "experiments" && route.collection === "default" && Boolean(route.resourceId) &&
    !route.executionKind && (!route.detailTab || route.detailTab === "tasks" || route.detailTab === "cases");
}

export function benchmarkResultsLocation(route: ModelsRoute, benchmarkId: string, executionLocation: "local" | "hosted"): ModelsRoute {
  const sameExecution = route.page === "experiments" && (route.resourceId === benchmarkId || route.benchmarkId === benchmarkId)
    && (!route.executionLocation || route.executionLocation === executionLocation);
  return modelsLocation("experiments", null, { area: route.area, projectId: route.projectId, query: route.query, after: route.after,
    collection: "results", benchmarkId, executionLocation,
    ...(sameExecution ? { passId: route.passId, caseKey: route.caseKey } : {}),
  });
}

export function modelsLocation(page: ModelsPage = "models", modelId: string | null = null, detail: Partial<Omit<ModelsRoute, "page" | "modelId">> = {}): ModelsRoute {
  if (page === "evaluations" && detail.collection === "review") return modelsLocation("labeling", modelId, { ...detail, collection: "default" });
  return { page, modelId: ["get-started", "home", "inbox", "datasets", "graders", "experiments"].includes(page) ? null : modelId, collection: page === "evaluations" ? "results" : "default", resourceId: null, detailTab: null, query: "", after: null, ...detail };
}

export function modelsRouteFromLocation(input: { pathname: string; search?: string }): ModelsRoute | null {
  const encoded = input.pathname.split("/").filter(Boolean);
  if (encoded[0] !== "models" && encoded[0] !== "console") return null;
  let parts: string[];
  try { parts = encoded.slice(1).map(decodeURIComponent); } catch { return null; }
  if (parts.some((part) => !part.trim() || part.length > 2_000 || part.includes("\u0000"))) return null;
  const pathModelId = parts[0] && !MODELS_PAGES.includes(parts[0] as ModelsPage) ? parts.shift()! : null;
  if (pathModelId && (pathModelId.length > 500 || ["projects", "scorers"].includes(pathModelId))) return null;
  if (parts[0] === "runs" && parts[1] === "evaluations") parts.splice(0, 2, "evaluations", "results");
  if (parts[0] === "runs" && parts[1] === "comparisons") parts.splice(0, 2, "evaluations", "comparisons");
  const pageSegment = parts.shift();
  const page = (pageSegment ?? "models") as ModelsPage;
  if (!MODELS_PAGES.includes(page) || pageSegment === "models" || (pathModelId && page === "get-started")) return null;
  let collection: ModelsCollection = page === "evaluations" ? "results" : "default";
  if (collections[page]?.includes(parts[0] as ModelsCollection)) collection = parts.shift() as ModelsCollection;
  else if (page === "evaluations" && parts.length) return null;
  if (page === "experiments" && parts[0] === "history") return null;
  const resourceId = parts.shift() ?? null;
  const detailTab = parts.shift() ?? null;
  if (parts.length || (detailTab && !resourceId)) return null;
  if ((page === "models" || page === "get-started" || page === "home") && resourceId) return null;
  if (collection === "drafts" || collection === "new") {
    if (!resourceId || detailTab) return null;
  } else if (collection === "series") {
    // A series entry is an identity, not a display tab.
  } else if (["review", "formats", "batches", "comparisons", "scorers", "combined"].includes(collection)) {
    if (detailTab) return null;
  } else if (detailTab && !detailTabs[page]?.includes(detailTab)) return null;
  if (page === "serving" && detailTab) return null;
  const query = new URLSearchParams(input.search ?? "");
  if ([...query.keys()].some((key) => !["model", "q", "after", "source", "project", "pass", "case", "dataset", "revision", "hash", "sort", "location", "kind", "benchmark", "setup", "output", "section", "graph", "review_source", "review_snapshot", "review_boundary", "review_revision"].includes(key)) || [...query.keys()].some((key) => query.getAll(key).length !== 1)) return null;
  const setup = query.get("setup");
  if (setup !== null && (!modelOverviewViews.includes(setup) || page !== "models" || (!pathModelId && setup !== "architecture"))) return null;
  let architecture: ArchitectureLocation | undefined;
  if (["output", "section", "graph"].some(key => query.has(key))) {
    const output = query.get("output");
    const section = query.get("section") ?? "overview";
    const descriptionHash = query.get("graph") ?? undefined;
    if (setup !== "architecture" || !pathModelId || !output || output.length > 4096 ||
        !/^(overview|layer-[0-9]{1,5}|changes-[0-9]{1,5})$/.test(section) ||
        (descriptionHash !== undefined && !/^[a-f0-9]{64}$/.test(descriptionHash)) ||
        (section !== "overview" && !descriptionHash)) return null;
    architecture = { output, section, descriptionHash };
  }
  const reviewFields = ["review_source", "review_snapshot", "review_boundary", "review_revision"] as const;
  const hasReview = reviewFields.some(key => query.has(key));
  if (hasReview && (page !== "datasets" || resourceId || query.get("location") === "local" || reviewFields.some(key => !query.get(key))
    || [query.get("review_source")!, query.get("review_boundary")!].some(id => !id.trim() || id.length > 500 || id.includes("\u0000"))
    || [query.get("review_snapshot")!, query.get("review_revision")!].some(hash => !/^[a-f0-9]{64}$/.test(hash)))) return null;
  const reviewSource = hasReview ? { id: query.get("review_source")!, snapshotHash: query.get("review_snapshot")!, boundaryId: query.get("review_boundary")!, boundaryRevisionHash: query.get("review_revision")! } : undefined;
  const sort = query.get("sort");
  if (sort !== null && (page !== "datasets" || !["id", "name", "updated"].includes(sort))) return null;
  const revision = query.has("revision") ? Number(query.get("revision")) : undefined;
  const contentHash = query.get("hash") ?? undefined;
  const permitsReleasePin=["datasets","graders"].includes(page);
  if ((revision !== undefined || contentHash !== undefined) && (!resourceId || !permitsReleasePin || !Number.isSafeInteger(revision) || revision! <= 0 || !/^[a-f0-9]{64}$/.test(contentHash ?? ""))) return null;
  const sourceId = query.get("source");
  const localGraderPin = page === "graders" && query.get("location") === "local" && Boolean(resourceId && revision && contentHash);
  if (sourceId !== null && ((page !== "labeling" && (page !== "evaluations" || collection !== "review") && !localGraderPin) ||
    !sourceId.trim() || sourceId.length > 500 || sourceId.includes("\u0000"))) return null;
  if (query.has("dataset") && (page !== "datasets" || !resourceId || query.get("dataset") !== "release")) return null;
  const hosted = hostedCatalogPages.includes(page);
  const nativeTraining = page === "runs" && isNativeTrainingResource(resourceId);
  const hostedTraining = isTrainingExecutionRoute(page, resourceId);
  const projectSelection = supportsProjectSelection(page);
  const executionLocation=query.get("location");
  if(executionLocation!==null&&(!hosted||!["local","hosted"].includes(executionLocation)))return null;
  const benchmarkId = query.get("benchmark");
  if (benchmarkId !== null && (page !== "experiments" || collection !== "results" || resourceId ||
    !executionLocation || !benchmarkId.trim() || benchmarkId.length > 200 || benchmarkId.includes("\u0000"))) return null;
  const executionKind=query.get("kind");
  if(executionKind!==null&&(page!=="experiments"||!resourceId||executionLocation==="local"||executionKind!=="recorded_evidence"))return null;
  if (encoded[0] === "console" && !hosted && !["runs", "evaluations", "labeling", "serving"].includes(page)) return null;
  const projectId = query.get("project") === "all" ? null : query.get("project");
  const passId = query.get("pass");
  const caseKey = query.get("case");
  if ([projectId, passId].some(id => id !== null && (!id.trim() || id.length > 240)) || (!projectSelection && projectId) || (page !== "experiments" && passId) || ((hosted || hostedTraining && !nativeTraining) && pathModelId)) return null;
  if (passId && !resourceId && !benchmarkId) return null;
  const pinnedDatasetTask = page === "datasets" && Boolean(resourceId && revision && contentHash) && query.get("dataset") === "release" && detailTab === "tasks";
  if (caseKey !== null && (!caseKey.trim() || caseKey.length > 8_000 || caseKey.includes("\u0000")
    || !pinnedDatasetTask && !hasBenchmarkTasksRoute({ page, collection, resourceId, detailTab, benchmarkId: benchmarkId ?? undefined,
      executionKind: executionKind ? "recorded_evidence" : undefined }))) return null;
  const legacyModelId = query.get("model");
  if (hosted && legacyModelId !== null) return null;
  if (pathModelId && legacyModelId && pathModelId !== legacyModelId) return null;
  const modelId = pathModelId ?? legacyModelId;
  if (page === "get-started" && query.size !== 0) return null;
  const search = query.get("q") ?? "";
  const after = query.get("after");
  if ((modelId !== null && (!modelId.trim() || modelId.length > 500)) || search.length > 1_000 || (after !== null && (!after.trim() || after.length > 2_000))) return null;
  const route = modelsLocation(page, modelId, { ...(architecture ? { architecture } : {}), ...(reviewSource ? { reviewSource } : {}), collection, resourceId, detailTab: setup ?? detailTab, query: search, after, ...(executionKind?{executionKind:"recorded_evidence" as const}:{}), ...(executionLocation?{executionLocation:executionLocation as "local"|"hosted"}:{}), ...(benchmarkId ? { benchmarkId } : {}), ...(sort ? { sort: sort as "id" | "name" | "updated" } : {}), ...(revision !== undefined ? { revision, contentHash } : {}), ...(query.get("dataset") === "release" ? { datasetKind: "release" } : {}), ...(encoded[0] === "console" ? { area: "console" } : {}), ...(projectSelection && query.has("project") ? { projectId } : {}), ...((hosted || hostedTraining) && query.has("pass") ? { passId } : {}), ...(sourceId !== null ? { sourceId } : {}), ...(caseKey !== null ? { caseKey } : {}) });
  // Unscoped device links still use the installation-owned reader, which can resolve their original workspace.
  if (page === "experiments" && (caseKey || passId) && resourceId && resourceId.length <= 200 && !isNativeTrainingResource(resourceId) &&
      !resourceId.startsWith("modification-recording:") && hasBenchmarkTasksRoute(route)) {
    const location = route.executionLocation ?? (resourceId.startsWith("local-") ? "local" : "hosted");
    if (location === "hosted" || (caseKey && route.projectId)) return benchmarkResultsLocation(route, resourceId, location);
  }
  return route;
}

export function modelsPath(route: ModelsRoute): string {
  const parts = [route.area === "console" ? "/console" : "/models"];
  if (route.modelId) parts.push(encodeURIComponent(route.modelId));
  if (route.page === "evaluations" && route.collection === "review") return modelsPath(modelsLocation("labeling", route.modelId, { area: route.area, projectId: route.projectId, collection: "default", resourceId: route.resourceId, sourceId: route.sourceId, query: route.query, after: route.after }));
  if (route.page === "evaluations") parts.push("runs", route.collection === "comparisons" ? "comparisons" : "evaluations");
  else {
    if (route.page !== "models") parts.push(route.page);
    if (route.collection !== "default") parts.push(route.collection);
  }
  if (route.resourceId) parts.push(encodeURIComponent(route.resourceId));
  if (route.resourceId && route.detailTab) parts.push(encodeURIComponent(route.detailTab));
  const query = new URLSearchParams();
  if (route.page === "models" && (route.modelId || route.detailTab === "architecture") && route.detailTab && modelOverviewViews.includes(route.detailTab)) query.set("setup", route.detailTab);
  if (query.get("setup") === "architecture" && route.modelId && route.architecture) {
    query.set("output", route.architecture.output);
    query.set("section", route.architecture.section);
    if (route.architecture.descriptionHash) query.set("graph", route.architecture.descriptionHash);
  }
  if (route.page === "datasets" && !route.resourceId && route.reviewSource) {
    query.set("review_source", route.reviewSource.id); query.set("review_snapshot", route.reviewSource.snapshotHash);
    query.set("review_boundary", route.reviewSource.boundaryId); query.set("review_revision", route.reviewSource.boundaryRevisionHash);
  }
  if(route.executionLocation)query.set("location",route.executionLocation);
  if (route.benchmarkId && route.page === "experiments" && route.collection === "results") query.set("benchmark", route.benchmarkId);
  if (route.projectId) query.set("project", route.projectId);
  else if (route.projectId === null && supportsProjectSelection(route.page)) query.set("project", "all");
  if (route.page === "datasets" && route.resourceId && route.datasetKind === "release") query.set("dataset", "release");
  if (route.page === "datasets" && route.sort) query.set("sort", route.sort);
  if (route.revision !== undefined && route.contentHash && route.resourceId && ["datasets", "graders"].includes(route.page)) { query.set("revision", String(route.revision)); query.set("hash", route.contentHash); }
  if (route.passId) query.set("pass", route.passId);
  if (route.caseKey && (hasBenchmarkTasksRoute(route) ||
    route.page === "datasets" && route.datasetKind === "release" && route.detailTab === "tasks" &&
    route.resourceId && route.revision && route.contentHash)) query.set("case", route.caseKey);
  if (route.page === "experiments" && route.resourceId && route.executionKind) query.set("kind",route.executionKind);
  if (route.query) query.set("q", route.query);
  if (route.after) query.set("after", route.after);
  if (route.sourceId && (route.page === "labeling" || (route.page === "evaluations" && route.collection === "review") ||
    route.page === "graders" && route.executionLocation === "local" && route.resourceId && route.revision && route.contentHash)) query.set("source", route.sourceId);
  return `${parts.join("/")}${query.size ? `?${query}` : ""}`;
}

export function changeModelsScope(route: ModelsRoute, modelId: string | null): ModelsRoute {
  return modelsLocation(route.page, modelId, { ...(route.area ? { area: route.area } : {}), ...(supportsProjectSelection(route.page) && route.projectId !== undefined ? { projectId: route.projectId } : {}), collection: route.collection === "new" || route.collection === "drafts" ? "default" : route.collection });
}

export function modelsResourceLocation(route: ModelsRoute, resourceId: string | null, detailTab: string | null = null): ModelsRoute {
  return { ...route, resourceId, detailTab, after: null, ...(resourceId !== route.resourceId ? {
    revision: undefined, contentHash: undefined, passId: undefined, caseKey: undefined, executionKind: undefined,
    ...(route.page === "graders" ? { sourceId: undefined } : {}),
  } : {}) };
}
