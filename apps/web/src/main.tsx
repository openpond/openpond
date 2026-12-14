import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppStartupBoundary } from "./components/splash/AppStartupBoundary";
import { isBenchmarkCollectionRoute, modelsRouteFromLocation } from "./components/labs/models-route";
import { preloadDesktopBootstrap } from "./startup/desktop-bootstrap";
import "./styles/base.css";

const App = lazy(() => import("./App").then((module) => ({ default: module.App })));

window.addEventListener("error", (event) => {
  void window.openpond?.logRendererError?.({
    type: "error",
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    error: event.error instanceof Error ? { name: event.error.name, message: event.error.message, stack: event.error.stack } : null,
  });
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  void window.openpond?.logRendererError?.({
    type: "unhandledrejection",
    reason: reason instanceof Error ? { name: reason.name, message: reason.message, stack: reason.stack } : String(reason),
  });
});

preloadDesktopBootstrap();

if (isBenchmarkCollectionRoute(modelsRouteFromLocation(window.location))) {
  // A direct Benchmarks launch can load its view while App connects to Native.
  void import("./components/labs/LabsRoute").catch(() => {
    // The route's lazy boundary handles any import failure.
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <AppStartupBoundary>
        <Suspense fallback={null}>
          <App />
        </Suspense>
      </AppStartupBoundary>
    </ErrorBoundary>
  </StrictMode>
);
