import { lazy, Suspense, useId, type ComponentProps } from "react";
import { X } from "lucide-react";
import { CreationDialog } from "../dialogs/CreationDialog";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { AppsView } from "./MainPaneLazyViews";
import type { AppSettingsRoute } from "./AppLazyPanels";
import "../../styles/app-shell/workspace-connections.css";

const Providers = lazy(() => import("../settings/ProviderConnectionsSettings").then(module => ({ default: module.ProviderConnectionsSettings })));
const tabs = [{ value: "apps", label: "Apps" }, { value: "providers", label: "Providers" }] as const;
export type ConnectionsSection = (typeof tabs)[number]["value"];

export function WorkspaceConnections({ settings, section, onSelect, onClose }: {
  settings: ComponentProps<typeof AppSettingsRoute>;
  section: ConnectionsSection;
  onSelect(section: ConnectionsSection): void;
  onClose(): void;
}) {
  const tabsId = useId();
  const { connection, payload, onPayload, onError, onToast } = settings;
  return <CreationDialog ariaLabel="Connections" className="workspace-connections-dialog" onClose={onClose}>
    <header className="workspace-connections-header">
      <h2>Connections</h2>
      <button type="button" className="desktop-rail-button" data-autofocus aria-label="Close Connections" onClick={onClose}>
        <X size={18} aria-hidden />
      </button>
    </header>
    <WorkspaceTabs className="workspace-connections-tabs" label="Connections sections" idPrefix={tabsId}
      value={section} tabs={tabs} onSelect={onSelect} />
    {tabs.map(({ value, label }) => <div key={value} role="tabpanel" id={`${tabsId}-${value}-panel`}
      aria-labelledby={`${tabsId}-${value}`} className="workspace-connections-panel" hidden={section !== value}>
      {section === value && <Suspense fallback={<p role="status">Loading {label.toLowerCase()}…</p>}>
        {value === "apps" ? <AppsView account={payload?.account ?? null} payload={payload} onPayload={onPayload}
          connection={connection} defaultTeamId={payload?.preferences.defaultTeamId ?? null} onToast={onToast} />
          : <Providers embedded payload={payload} connection={connection} onPayload={onPayload} onError={onError} />}
      </Suspense>}
    </div>)}
  </CreationDialog>;
}
