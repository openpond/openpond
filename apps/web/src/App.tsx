// The HTML shell already styles the splash. Load workspace CSS alongside
// the app graph so it cannot block the initial bootstrap request.
import "./workspace.css";
import { createWorkspaceQueryClient } from "./lib/query-client";
import { StartupDock } from "./components/workspace/dock/DockSurface";
import { AppRuntimeView } from "./app/AppRuntimeView";
import { QueryClientProvider } from "@tanstack/react-query";
import { useAppPrimaryRuntime } from "./app/useAppPrimaryRuntime";
import { useAppSecondaryRuntime } from "./app/useAppSecondaryRuntime";
import { DesktopGettingStarted } from "./components/onboarding/DesktopGettingStarted";
import { NativeLoginProvider } from "./components/terminal/NativeLoginProvider";
import { AppToastProvider } from "./app/AppToastContext";
import { useAppStartupProgress } from "./components/splash/AppStartupBoundary";
import { DesktopCorrectionsProvider } from "./components/chat/DesktopCorrectionsContext";
import { ProviderPlanUsageBootstrapContext } from "./hooks/useProviderPlanUsage";
import { useCallback, useMemo } from "react";
import type { ProviderSettings } from "@openpond/contracts";

const queries = createWorkspaceQueryClient();

export function App() {
  return <QueryClientProvider client={queries}><StartupDock><AppRuntime /></StartupDock></QueryClientProvider>;
}

function AppRuntime() {
  const primary = useAppPrimaryRuntime();
  const secondary = useAppSecondaryRuntime(primary);
  const usageBootstrap = useMemo(() => ({ connection: primary.connection, usage: primary.bootstrap?.providerPlanUsage ?? {} }), [primary.connection, primary.bootstrap?.providerPlanUsage]);
  useAppStartupProgress(primary.startup);
  const { setBootstrap } = primary;
  const serverId = primary.bootstrap?.server.id;
  // Native setup changes providers only. Reapplying bootstrap also replays
  // sessions, approvals and event cursors that may have changed during login.
  const onProviders = useCallback((providers: ProviderSettings) => {
    setBootstrap(current => current && current.server.id === serverId && current.providers !== providers
      ? { ...current, providers } : current);
  }, [serverId, setBootstrap]);
  return <AppToastProvider showToast={primary.showToast}><NativeLoginProvider connection={primary.connection} onProviders={onProviders}>
    <ProviderPlanUsageBootstrapContext.Provider value={usageBootstrap}>
    <DesktopCorrectionsProvider connection={primary.connection} payload={primary.bootstrap} teamId={primary.resourceWorkspaceId}>
    <AppRuntimeView primary={primary} secondary={secondary} />
    <DesktopGettingStarted ready={primary.startup.ready} connection={primary.connection}
      payload={primary.bootstrap} onPayload={primary.applyBootstrapPayload} onProviders={onProviders} />
    </DesktopCorrectionsProvider>
    </ProviderPlanUsageBootstrapContext.Provider>
  </NativeLoginProvider></AppToastProvider>;
}
