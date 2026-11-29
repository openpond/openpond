import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Sidebar } from "../sidebar/Sidebar";
import { DesktopNavigationRail } from "../sidebar/DesktopNavigationRail";
import { CloudSetupDialog } from "../workspace/CloudSetupDialog";
import { AppLazyPanels, AppSettingsRoute } from "./AppLazyPanels";
import { AppToast as AppToastView } from "./AppToast";
import { AppTopBar } from "./AppTopBar";
import { PageChromeProvider } from "./PageChrome";
import type { MainPaneProps } from "./main-pane-types";
import { ProjectConfirmDialog } from "./ProjectConfirmDialog";
import { RenderCommitBoundary } from "../../lib/render-commit-metrics";
import type { ModelsRoute } from "../labs/models-route";

const MainPane = lazy(() =>
  import("./MainPane").then((module) => ({ default: module.MainPane }))
);
const BenchmarkCollectionPane = lazy(() =>
  import("./BenchmarkCollectionPane").then((module) => ({ default: module.BenchmarkCollectionPane }))
);

export type AppShellControllerProps = {
  className: string;
  style: CSSProperties;
  sidebar: ComponentProps<typeof Sidebar>;
  topBar: ComponentProps<typeof AppTopBar>;
  mainPane: MainPaneProps;
  benchmarkCollection: ModelsRoute | null;
  cloudSetup: ComponentProps<typeof CloudSetupDialog>;
  projectConfirm: ComponentProps<typeof ProjectConfirmDialog>;
  lazyPanels: ComponentProps<typeof AppLazyPanels>;
  toast: ComponentProps<typeof AppToastView>;
};

export function AppShellController({
  className,
  style,
  sidebar,
  topBar,
  mainPane,
  benchmarkCollection,
  cloudSetup,
  projectConfirm,
  lazyPanels,
  toast,
}: AppShellControllerProps) {
  // A direct Benchmarks launch can leave the main pane unloaded. Keep its
  // state once another destination has used it.
  const [mainPaneVisited, setMainPaneVisited] = useState(false);
  useEffect(() => {
    if (!benchmarkCollection && !mainPaneVisited) setMainPaneVisited(true);
  }, [benchmarkCollection, mainPaneVisited]);
  const queries = useQueryClient();
  const benchmarkSearch = benchmarkCollection?.query;
  const { connection, resourceWorkspaceId } = mainPane;
  const account = mainPane.bootstrap?.account;
  const actorId = account?.state === "signed_in" ? account.profile?.id : null;
  const accountKey = `${account?.apiBaseUrl ?? ""}:${account?.activeProfile?.handle ?? ""}`;
  useEffect(() => {
    if (benchmarkSearch === undefined || !connection || !resourceWorkspaceId || !actorId) return;
    // The table subscribes to these same scoped queries when it mounts.
    let current = true;
    void import("../labs/workspace/experiment-catalog-queries")
      .then(({ prefetchBenchmarkCatalog }) => {
        if (current) return prefetchBenchmarkCatalog(
          queries, connection, { teamId: resourceWorkspaceId, actorId, accountKey }, benchmarkSearch,
        );
      })
      .catch(() => { /* The collection handles request errors and retries. */ });
    return () => { current = false; };
  }, [queries, benchmarkSearch, connection, resourceWorkspaceId, actorId, accountKey]);

  return (
    <PageChromeProvider>
    <div className={className} style={style}>
      <DesktopNavigationRail sidebar={sidebar} open={topBar.sidebarOpen} provider={mainPane.activeProvider} />
      {topBar.sidebarAvailable !== false ? <RenderCommitBoundary id="sidebar">
        <Sidebar {...sidebar} open={topBar.sidebarOpen} />
        {topBar.sidebarOpen ? (
          <div
            className="sidebar-resize-handle"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            onPointerDown={sidebar.onSidebarResizeStart}
          />
        ) : null}
      </RenderCommitBoundary> : null}

      <div className="content-shell">
        <AppTopBar {...topBar} />
        {benchmarkCollection ? (
          <Suspense fallback={<main className="main-pane" aria-busy="true" aria-label="Loading Benchmarks" />}>
            <BenchmarkCollectionPane pane={mainPane} route={benchmarkCollection} />
          </Suspense>
        ) : null}
        {!benchmarkCollection || mainPaneVisited ? (
          <Suspense fallback={benchmarkCollection ? null :
            <main className="main-pane" aria-busy="true" aria-label="Loading workspace" />}>
            <MainPane {...mainPane} hideForBenchmarkCollection={Boolean(benchmarkCollection)} />
          </Suspense>
        ) : null}
        <div className="app-toast-anchor"><AppToastView {...toast} /></div>
      </div>

      <CloudSetupDialog {...cloudSetup} />
      <ProjectConfirmDialog {...projectConfirm} />
      <AppLazyPanels {...lazyPanels} />
    </div>
    </PageChromeProvider>
  );
}

export type AppSettingsControllerProps = {
  settings: ComponentProps<typeof AppSettingsRoute>;
  toast: ComponentProps<typeof AppToastView>;
};

export function AppSettingsController({ settings, toast }: AppSettingsControllerProps) {
  return (
    <div className="app-settings-shell">
      <AppSettingsRoute {...settings} />
      <div className="app-toast-anchor"><AppToastView {...toast} /></div>
    </div>
  );
}
