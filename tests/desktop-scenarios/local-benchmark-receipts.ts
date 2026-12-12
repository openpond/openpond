import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LocalProject } from "@openpond/contracts";
import { LOCAL_RUN_RECEIPT_DIRECTORY } from "@openpond/contracts/workspaces";
import { desktopScenario } from "../../scripts/desktop-harness/scenario.js";
import { waitForRendererCondition } from "./helpers.js";

// A project with only file receipts should discover them in Benchmarks, and
// selecting a receipt must narrow the same workspace's Results to that run.
export default desktopScenario({
  name: "local-benchmark-receipts",
  mode: "isolated",
  timeoutMs: 60_000,
  async run(harness) {
    if (harness.launchMode !== "isolated") throw new Error("Use an isolated Desktop for this scenario.");
    const folder = await mkdtemp(path.join(tmpdir(), "openpond-benchmark-receipts-"));
    const receiptFolder = path.join(folder, LOCAL_RUN_RECEIPT_DIRECTORY);
    const host = "#benchmark-receipt-scenario";
    try {
      const { project } = await harness.api.fetchJson<{ project: LocalProject }>("/v1/projects", {
        method: "POST", body: { path: folder, name: "Receipt fixture" },
      });
      await waitForRendererCondition(harness, `["react.js", "react-dom_client.js", "@tanstack_react-query.js"].every(name =>
        performance.getEntriesByType("resource").some(({ name: url }) =>
          new URL(url).pathname.endsWith("/" + name) && new URL(url).searchParams.has("v")))`, "Vite renderer dependencies");
      await harness.renderer.evaluate(`(async () => {
        const dependency = name => {
          const entry = performance.getEntriesByType("resource").find(({ name: url }) =>
            new URL(url).pathname.endsWith("/" + name) && new URL(url).searchParams.has("v"));
          if (!entry) throw new Error("Vite dependency missing: " + name);
          return import(entry.name);
        };
        const [{ default: React }, dom, query, page, memberships, workspace, routes, focus, results, setup] = await Promise.all([
          dependency("react.js"), dependency("react-dom_client.js"), dependency("@tanstack_react-query.js"),
          import("/src/components/labs/workspace/UnifiedExperimentsPage.tsx"),
          import("/src/hooks/useProjectMemberships.tsx"),
          import("/src/components/labs/workspace/workspace-api.ts"),
          import("/src/components/labs/models-route.ts"),
          import("/src/components/labs/workspace/research-results-focus.ts"),
          import("/src/components/labs/workspace/ResultsHistory.tsx"),
          import("/src/components/labs/workspace/EvaluationSetupState.tsx"),
        ]);
        const connection = ${JSON.stringify({ ...harness.api.connection, platform: process.platform })};
        const project = ${JSON.stringify(project)};
        const api = workspace.createWorkspaceApi(connection, { teamId: "receipt-fixture", accountKey: "fixture", projectId: null });
        const local = workspace.workspaceApiForLocation(api, "local");
        const el = React.createElement;
        const container = document.createElement("div");
        container.id = "benchmark-receipt-scenario";
        container.className = "workspace-dock-host";
        Object.assign(container.style, { position: "fixed", inset: "0", zIndex: "10000",
          display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", background: "var(--surface-raised)" });
        document.body.append(container);
        const root = (dom.default ?? dom).createRoot(container);
        const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
        const hosted = workspace.workspaceApiForLocation(api, "hosted");
        const date = "2026-01-01T00:00:00Z";
        client.setQueryData(["unified-experiments", hosted.key, "drafts", ""], { pages: [{
          items: [{ id: "fixture-definition", status: "draft", createdAt: date, updatedAt: date,
            draft: { name: "Saved benchmark definition", operationType: "evaluate" } }], nextCursor: null,
        }], pageParams: [null] });
        const resultsRoute = routes.modelsLocation("experiments", null, { collection: "results" });
        function Fixture() {
          const [route, navigate] = React.useState(() => routes.modelsLocation("experiments"));
          const [selection, selectLocalHistoryBenchmark] = React.useState(null);
          const [showResults, setShowResults] = React.useState(false);
          React.useEffect(() => {
            window.benchmarkReceiptScenario = { showResults: () => setShowResults(true),
              dispose: () => { root.unmount(); client.clear(); container.remove(); } };
            return () => { delete window.benchmarkReceiptScenario; };
          }, []);
          return el(focus.ResearchResultsFocus.Provider, { value: {
            localHistoryBenchmark: selection, selectLocalHistoryBenchmark,
            filterResults: true, resultsModel: null, resultsBenchmark: selection,
            clearBenchmark: () => selectLocalHistoryBenchmark(null),
          } }, el("section", { className: "evaluation-workspace-main", "aria-label": "Benchmarks fixture" },
            el(setup.EvaluationSetupProvider, null, el(page.UnifiedExperimentsPage, { api, route, navigate }))),
          showResults ? el("section", { className: "evaluation-workspace-main", "aria-label": "Results fixture" },
            el(results.ResultsHistory, { rows: [], route: resultsRoute, navigate() {}, loading: false,
              sources: { local }, allowLocalRuns: true })) : null);
        }
        root.render(el(query.QueryClientProvider, { client },
          el(memberships.ProjectMembershipProvider, { scope: null, connection, localProjects: [project],
            workspaceName: null, scopedModelProjects: [], trainingFolders: [], unavailableFolders: new Set(),
            recheckFolders() {}, projectKey: null, collectionVisible: true }, el(Fixture))));
      })()`);
      await waitForRendererCondition(harness, `Boolean(document.querySelector("${host} h1"))`, "benchmark catalog");
      const catalog = `${host} table[aria-label="Benchmarks"]`;
      await mkdir(receiptFolder, { recursive: true });
      for (const [id, name, split] of [["validation", "Validation sweep", "validation"], ["test", "Frozen sweep", "test"]]) {
        await writeFile(path.join(receiptFolder, `${id}.json`), JSON.stringify({
          schemaVersion: "openpond.local-run.v1", id, name, split, method: "Fixture method", sampleCount: 112,
          model: "Recorded model", harness: "Recorded harness",
          startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:01:00Z", metrics: [{ label: "Accuracy", value: 0.75 }],
        }));
      }
      const resultTable = `${host} table[aria-label="Run results"]`;
      const names = (table: string) => `document.querySelector(${JSON.stringify(table)})?.textContent ?? ""`;
      const bothReceipts = (table: string) => `["Validation sweep", "Frozen sweep"].every(name => (${names(table)}).includes(name))`;
      await waitForRendererCondition(harness, `${bothReceipts(catalog)} &&
        (${names(catalog)}).includes("Saved benchmark definition")`, "definitions and receipts in one Benchmarks table");
      await waitForRendererCondition(harness, `["Recorded model", "Recorded harness", "112"].every(
        value => (${names(catalog)}).includes(value))`, "receipt metadata in the benchmark columns");
      await harness.renderer.evaluate("window.benchmarkReceiptScenario.showResults(); true");
      await waitForRendererCondition(harness, bothReceipts(resultTable), "both receipts in Results");
      await harness.renderer.setViewport?.(1680, 900);
      await waitForRendererCondition(harness, `["Model", "Harness", "Tasks", "Started"].every(label =>
        [...document.querySelectorAll(${JSON.stringify(`${catalog} th`)})].some(
          heading => heading.textContent.trim() === label && heading.getClientRects().length))`, "desktop benchmark columns");
      await harness.screenshot("all-benchmarks");
      await harness.renderer.setViewport?.(950, 800);
      await harness.renderer.evaluate(`document.querySelector('${catalog} [aria-label="Details for Frozen sweep"]').click(); true`);
      await waitForRendererCondition(harness, `[...document.querySelectorAll(${JSON.stringify(`${catalog} td`)})].some(
        cell => cell.textContent.includes("Recorded harness") && cell.getClientRects().length)`, "harness detail in a narrow pane");
      await harness.renderer.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${catalog} button`)})]
        .find(button => button.textContent === "Frozen sweep").click(); true`);
      await waitForRendererCondition(harness, `(${names(resultTable)}).includes("Frozen sweep") &&
        !(${names(resultTable)}).includes("Validation sweep")`, "selected receipt filters Results");
      await harness.renderer.evaluate(`document.querySelector('${host} [aria-label="Clear local benchmark selection"]').click(); true`);
      await waitForRendererCondition(harness, bothReceipts(resultTable), "clearing selection restores Results");
      harness.recordAssertion("receiptOnlyHistoryFiltersResults", true);
    } finally {
      try { await harness.renderer.evaluate("window.benchmarkReceiptScenario?.dispose(); true"); }
      finally { await rm(folder, { recursive: true, force: true }); }
    }
  },
});
