import { createWorkspaceQueryClient } from "./lib/query-client";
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
import { useMemo } from "react";

const queries = createWorkspaceQueryClient();

export function App() {
  return <QueryClientProvider client={queries}><AppRuntime /></QueryClientProvider>;
}

function AppRuntime() {
  const primary = useAppPrimaryRuntime();
  const secondary = useAppSecondaryRuntime(primary);
  const usageBootstrap = useMemo(() => ({ connection: primary.connection, usage: primary.bootstrap?.providerPlanUsage ?? {} }), [primary.connection, primary.bootstrap?.providerPlanUsage]);
  useAppStartupProgress(primary.startup);
  return <AppToastProvider showToast={primary.showToast}><NativeLoginProvider connection={primary.connection} onProviders={providers => {
    if (primary.bootstrap) primary.applyBootstrapPayload({ ...primary.bootstrap, providers });
  }}>
    <ProviderPlanUsageBootstrapContext.Provider value={usageBootstrap}>
    <DesktopCorrectionsProvider connection={primary.connection} payload={primary.bootstrap} teamId={primary.resourceWorkspaceId}>
    <AppRuntimeView primary={primary} secondary={secondary} />
    <DesktopGettingStarted ready={primary.startup.ready} connection={primary.connection}
      payload={primary.bootstrap} onPayload={primary.applyBootstrapPayload} />
    </DesktopCorrectionsProvider>
    </ProviderPlanUsageBootstrapContext.Provider>
  </NativeLoginProvider></AppToastProvider>;
}
