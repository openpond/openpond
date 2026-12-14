import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { workspacePresented } from "../../startup/after-workspace-paint";
import { appStartupState, type AppStartupState } from "../../startup/app-startup";
import { AppSplash } from "./AppSplash";

const StartupContext = createContext<((startup: AppStartupState) => void) | null>(null);

/** Own the splash above Suspense so loading the app cannot restart its animation. */
export function AppStartupBoundary({ children }: { children: ReactNode }) {
  const [startup, setStartup] = useState(() => appStartupState("connecting"));
  // A stalled dynamic import never mounts AppRuntime or its normal retry controls.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (startup.ready || startup.error) { setStalled(false); return; }
    const timer = window.setTimeout(() => {
      setStalled(true);
      void window.openpond?.presentStartup?.(false);
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [startup.ready, startup.error]);
  const progress = stalled && !startup.error ? {
    ...startup, error: "The workspace is taking longer than expected to load.",
    retry: () => window.location.reload(),
  } : startup;
  return (
    <StartupContext.Provider value={setStartup}>
      {!startup.ready ? <AppSplash startup={progress} /> : null}
      {children}
    </StartupContext.Provider>
  );
}

export function useAppStartupProgress(startup: AppStartupState) {
  const reportStartup = useContext(StartupContext);
  const { stage, label, ready, error, retrying, retry } = startup;
  useLayoutEffect(() => {
    if (ready) {
      performance.mark("openpond.startup.workspace");
      void window.openpond?.presentStartup?.(true).then(workspacePresented, workspacePresented);
    } else if (error) {
      void window.openpond?.presentStartup?.(false);
    }
  }, [ready, error]);
  // Commit readiness and recovery controls before paint, alongside the app view.
  useLayoutEffect(() => {
    reportStartup?.({ stage, label, ready, error, retrying, retry });
  }, [reportStartup, stage, label, ready, error, retrying, retry]);
}
