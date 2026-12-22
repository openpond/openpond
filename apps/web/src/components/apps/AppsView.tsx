import { connectionUrl, useServiceDirectory } from "../schedules/AgentConnections";
import { RemoteMcpRow } from "./RemoteMcpRow";
import { workRuntimes } from "../../lib/connected-app-runtimes";
import { selectAccount, selectedAccount } from "../../lib/personal-google-selection";
import { DropdownSelect } from "../DropdownSelect";
import { CreationDialog } from "../dialogs/CreationDialog";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { ConnectedAgentsView } from "./ConnectedAgentsView";
import type {
  AccountState,
  BootstrapPayload,
  ConnectedAppCatalogEntry,
  ConnectedAppId,
  ConnectedAppStatusRow,
} from "@openpond/contracts";
import { DRIVE_FILE_SCOPE } from "@openpond/contracts/connected-apps";
import { buildConnectedAppInstallUrl, remoteMcpSetupUrl } from "@openpond/contracts";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import "../../styles/apps/apps.css";
import type { ClientConnection } from "../../api";
import { useConnectedAppStatus } from "../../hooks/useConnectedAppStatusRows";
import { useErrorToast } from "../../app/AppToastContext";
import { openPondAccountScopeKey } from "../../lib/account-scope";
import { desktopProfileScope } from "../../lib/desktop-profile-scope";
import { connectionQueryScope } from "../../lib/query-scope";
import { connectedAppIconUrl, OPENPOND_ICON_URL } from "../../lib/public-assets";
import {
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Search,
  X,
} from "../icons";

type AppsViewProps = {
  account: AccountState | null;
  payload: BootstrapPayload | null;
  onPayload(payload: BootstrapPayload): void;
  connection: ClientConnection | null;
  active?: boolean;
  defaultTeamId?: string | null;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
};

const APP_FILTERS = ["For agents", "Featured", "Productivity", "Developer tools"] as const;
type AppFilter = (typeof APP_FILTERS)[number];

const FEATURED_APP_IDS = new Set<ConnectedAppId>(["slack", "google", "drive", "gmail", "github", "mcp"]);

export function AppsView({ account, active = true, connection, defaultTeamId, onToast, payload, onPayload }: AppsViewProps) {
  const [page, setPage] = useState<"agents" | "apps">("apps");
  const tabsId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const retryFocusOwner = useRef<string | null>(null);
  const retryRequest = useRef<{ owner: string } | null>(null);
  const [retryingOwner, setRetryingOwner] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ id: ConnectedAppId; owner: string } | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<AppFilter>("For agents");
  const accountScopeKey = openPondAccountScopeKey(account);
  const status = useConnectedAppStatus(connection, accountScopeKey, defaultTeamId ?? null, active && page === "apps");
  const statusRows = status.rows;
  const canOpenDetails = !accountScopeKey || status.hasStatus;
  const owner = JSON.stringify([connectionQueryScope(connection), accountScopeKey, defaultTeamId ?? null]);
  const retrying = retryingOwner === owner;
  const retryBusy = status.fetching || retrying;
  const showRetry = Boolean(status.error) || retrying;
  const selectedApp = active && page === "apps" && canOpenDetails && selection?.owner === owner
    ? statusRows.find(app => app.id === selection.id) : null;
  useLayoutEffect(() => {
    const focusedOwner = retryFocusOwner.current;
    if (focusedOwner === owner && active && page === "apps" && showRetry) return;
    retryFocusOwner.current = null;
    if (active && page === "apps" && status.hasStatus && focusedOwner === owner && document.activeElement === document.body) {
      searchRef.current?.focus();
    }
  }, [active, owner, page, showRetry, status.hasStatus]);
  useEffect(() => {
    if (!selection || selectedApp) return;
    setSelection(null);
    if (active && page === "apps" && document.activeElement === document.body) {
      (retryRef.current ?? searchRef.current)?.focus();
    }
  }, [active, page, selection, selectedApp]);
  useErrorToast(status.error, { enabled: active && page === "apps", prefix: "App connections" });
  const accountBaseUrl = account?.baseUrl ?? account?.activeProfile?.baseUrl ?? null;
  const profileScope = desktopProfileScope(payload, defaultTeamId ?? payload?.preferences.defaultTeamId ?? null);
  const setupTeamId = connectedAppSetupTeamId(defaultTeamId, status.teamId);
  const actorId = account?.profile?.id;
  const directory = useServiceDirectory(
    connection && actorId && setupTeamId ? { connection, owner: { actorId, teamId: setupTeamId } } : null,
    active && page === "apps" && status.hasStatus,
  );
  useErrorToast(directory.error, { enabled: active && page === "apps", prefix: "Connections" });
  const filteredApps = useMemo(
    () => statusRows.filter((app) => appMatchesFilter(app, filter)).filter((app) => appMatchesSearch(app, search)),
    [filter, search, statusRows],
  );

  const term = search.trim().toLowerCase();
  const settingsBase = remoteMcpSetupUrl(accountBaseUrl, setupTeamId);
  const services = directory.data?.providers ?? [];
  const accounts = directory.data?.connections ?? [];
  const serviceByAccount = new Map(accounts.map((row) => [row.id, row.serviceId ?? row.provider]));
  const rows = filteredApps.map((app) => ({
    id: app.id as string,
    label: app.label,
    connected: app.connected,
    view: (
      <ConnectedAppRow
        app={app}
        key={app.id}
        available={canOpenDetails}
        onSelect={() => setSelection({ id: app.id, owner })}
      />
    ),
  }));
  // Work permissions stay scoped to the original grant. Use the full set when
  // editing one service, so saving cannot clear another service's selections.
  const additional = services.filter((item) => !statusRows.some((row) => row.id === item.id));
  for (const tool of status.remoteMcpTools) {
    if (!serviceByAccount.has(tool.connectionId)) {
      const id = "custom:" + tool.connectionId;
      serviceByAccount.set(tool.connectionId, id);
      additional.push({
        id,
        name: tool.serverName,
        connected: true,
        setupPath: "",
        permission: "Manage approved read tools",
      });
    }
  }
  for (const item of additional) {
    if (filter === "Featured") continue;
    const developer = item.id === "sentry" || item.id.startsWith("custom:");
    if ((filter === "Productivity" && developer) || (filter === "Developer tools" && !developer)) continue;
    const tools = status.remoteMcpTools.filter((tool) => serviceByAccount.get(tool.connectionId) === item.id);
    const linked = accounts.filter((row) => row.serviceId === item.id);
    if (
      ![item.name, item.permission, ...linked.map((c) => c.name), ...tools.map((t) => t.name)].some((value) =>
        value?.toLowerCase().includes(term),
      )
    )
      continue;
    rows.push({
      id: item.id,
      label: item.name,
      connected: !!item.connected,
      view: (
        <RemoteMcpRow
          key={owner + item.id}
          label={item.name}
          description={item.permission ?? "Choose read tools"}
          connected={!!item.connected}
          available={canOpenDetails}
          tools={tools}
          allTools={status.remoteMcpTools}
          accountKey={accountScopeKey}
          teamId={setupTeamId}
          onManage={(server) => openSetup(connectionUrl(settingsBase, setupTeamId, item.id, false, server))}
        />
      ),
    });
  }
  rows.sort((a, b) => Number(b.connected) - Number(a.connected) || a.label.localeCompare(b.label));
  const showCustom = filter !== "Productivity" && filter !== "Featured" && "add custom mcp server".includes(term);

  function retryStatus() {
    if (retryBusy || retryRequest.current?.owner === owner) return;
    const request = { owner };
    retryRequest.current = request;
    setRetryingOwner(owner);
    if(directory.isEnabled)void directory.refetch();
    void status.refresh({ cancelRefetch: false }).finally(() => {
      if (retryRequest.current !== request) return;
      retryRequest.current = null;
      setRetryingOwner(null);
    });
  }

  function openInstallUrl(app: ConnectedAppStatusRow) {
    if (app.id==="slack"||app.id==="microsoft_teams") {
      openSetup(connectionUrl(remoteMcpSetupUrl(accountBaseUrl,setupTeamId),setupTeamId,app.id));
      return;
    }
    const url = buildConnectedAppInstallUrl({
      appId: app.id,
      baseUrl: accountBaseUrl,
      teamId: setupTeamId,
    });
    openSetup(url);
  }

  function openSetup(url: string) {
    void openExternalUrl(url).catch((caught) => {
      onToast?.(caught instanceof Error ? caught.message : String(caught), "error");
    });
  }

  return (
    <div className="apps-workspace-view">
      <WorkspaceTabs label="Apps pages" idPrefix={tabsId} className="apps-page-tabs" value={page} onSelect={setPage}
        tabs={[{ value: "apps", label: "Services" }, { value: "agents", label: "Fix-it" }]} />
      <div role="tabpanel" id={`${tabsId}-${page}-panel`} aria-labelledby={`${tabsId}-${page}`}>
      {page === "agents" ? <ConnectedAgentsView key={JSON.stringify([connectionQueryScope(connection), profileScope])} connection={connection} payload={payload} scope={profileScope} active={active} onPayload={onPayload} onToast={onToast} /> : <section className="connected-apps-view" aria-label="Connections">
      <div className="connected-apps-toolbar" role="group" aria-label="Find connections">
        <label className="connected-apps-search">
          <Search size={15} aria-hidden="true" />
          <input ref={searchRef} aria-label="Search connections" onChange={event => setSearch(event.target.value)}
            placeholder="Search connections" type="search" value={search} />
        </label>
        <DropdownSelect label="App category" value={filter} compact floating topLayer
          options={APP_FILTERS.map(value => ({ value, label: value }))}
          onChange={value => setFilter(value as AppFilter)} />
        {(showRetry || directory.isError) && <button key={owner} ref={retryRef} type="button" className="training-text-button" aria-disabled={retryBusy}
          onFocus={() => { retryFocusOwner.current = owner; }} onBlur={() => { retryFocusOwner.current = null; }}
          onClick={retryStatus}>Retry app status</button>}
      </div>

      {!canOpenDetails && (status.fetching ? <p role="status">Loading app status…</p>
        : !connection ? <p>Connect to OpenPond to check app status.</p> : null)}
      <div className="connected-apps-list">
        {rows.map(row=>row.view)}
        {showCustom && <button type="button" className="connected-app-row" disabled={!canOpenDetails}
          onClick={()=>openSetup(connectionUrl(settingsBase,setupTeamId,"custom"))}>
          Add custom MCP server <ExternalLink size={15}/></button>}
        {!showCustom && rows.length===0 && <div className="connected-apps-empty">No matching connections.</div>}
      </div>

      {selectedApp ? (
        <ConnectedAppInstallDialog
          app={selectedApp}
          accountKey={accountScopeKey}
          teamId={setupTeamId}
          onClose={() => setSelection(null)}
          onInstall={() => openInstallUrl(selectedApp)}
        />
      ) : null}
    </section>}
      </div>
    </div>
  );
}

export function connectedAppSetupTeamId(
  defaultTeamId: string | null | undefined,
  statusTeamId: string | null | undefined,
): string | null {
  const explicitTeamId = defaultTeamId?.trim();
  if (explicitTeamId) return explicitTeamId;
  return statusTeamId?.trim() || null;
}

export function ConnectedAppRow({
  app,
  onSelect,
  available = true,
}: {
  app: ConnectedAppStatusRow;
  onSelect: () => void;
  available?: boolean;
}) {
  return (
    <button className="connected-app-row" disabled={!available} onClick={onSelect} type="button">
      <span className="connected-app-row-main">
        <AppIcon appId={app.id} />
        <span className="connected-app-copy">
          <span className="connected-app-title">
            <strong>{app.label}</strong>
            <span>
              {app.shortLabel !== app.label ? app.shortLabel : app.category}
            </span>
          </span>
          <span>{app.description}</span>
          <span className="connected-app-capability-row">
            {app.capabilityLabels.slice(0, 2).map((label) => (
              <span key={label}>{label}</span>
            ))}
            {app.capabilityLabels.length > 2 ? <span>+{app.capabilityLabels.length - 2}</span> : null}
          </span>
        </span>
      </span>
      {available && <>
        <span className={`connected-app-status-pill ${app.status}`}>{app.statusLabel}</span>
        <ChevronRight size={16} />
      </>}
    </button>
  );
}

function ConnectedAppInstallDialog({
  app, accountKey, teamId,
  onClose,
  onInstall,
}: {
  app: ConnectedAppStatusRow;
  accountKey: string | null;
  teamId: string | null;
  onClose: () => void;
  onInstall: () => void;
}) {
  const personal = app.id === "gmail" || app.id === "drive" ? app.id : null;
  const [, refreshSelection] = useState(0);
  const activeConnections = app.connections.filter((connection) => connection.status === "active");
  return (
    <CreationDialog ariaLabel={`Connect ${app.label}`} className="connected-app-dialog" onClose={onClose}>
        <button className="connected-app-dialog-close" type="button" aria-label="Close app details" onClick={onClose}>
          <X size={17} />
        </button>
        <div className="connected-app-dialog-identity">
          <span className="openpond-mark">
            <img alt="" src={OPENPOND_ICON_URL} />
          </span>
          <span className="connection-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <AppIcon appId={app.id} />
        </div>
        <h2>{app.connected ? app.label : "Connect " + app.label}</h2>
        <div className={app.connected ? "connected-app-approval connected" : "connected-app-approval"}>
          {app.connected && <CheckCircle2 size={16} />}
          <span>{app.statusLabel}</span>
        </div>
        <div className="connected-app-dialog-body">
          {!personal && <section>
            <h3>Account access</h3>
            <p>
              The web flow shows the provider account, workspace, and requested access before anything is connected.
            </p>
          </section>}
          {(!personal || activeConnections.length > 0) && <section>
            <h3>Connected account</h3>
            <p>{accountSummary(activeConnections)}</p>
          </section>}
          <section>
            <h3>{personal === "gmail" ? "Read-only access" : "Available capabilities"}</h3>
            <div className="connected-app-dialog-capabilities">
              {app.capabilities.map((capability) => (
                <span key={capability.id}>{capability.label}</span>
              ))}
            </div>
          </section>
          {personal ? (
            <section>
              <h3>{app.label} access in Work</h3>
              {!teamId || !accountKey ? <p>Select an OpenPond workspace first.</p> :
                activeConnections.length ? <>
                  <p>Choose access for each agent in this workspace. Changes apply from the next turn.</p>
                  {personal === "drive" && (
                    <p>Access is limited to files created by or opened with OpenPond.</p>
                  )}
                  {workRuntimes.map(([runtime,label])=>{
                    const options = [{value:"", label:"Off"}, ...activeConnections.flatMap(row => {
                      if (!row.id || row.teamId !== teamId) return [];
                      const account = row.accountLabel ?? app.label + " account";
                      if (personal === "gmail") return [{value: row.id, label: account}];
                      const choices = [{value: row.id, label: account + " · Read only"}];
                      if (row.scopes.includes(DRIVE_FILE_SCOPE)) {
                        choices.push({value: "write:" + row.id, label: account + " · Read and write"});
                      }
                      return choices;
                    })];
                    const saved = selectedAccount(personal, accountKey, teamId, runtime);
                    return <div className="connected-app-mailbox" key={runtime}><p>{label}</p><DropdownSelect label={label + " " + app.label + " account"}
                      value={options.some(option => option.value === saved) ? saved : ""}
                      options={options} floating topLayer
                      onChange={id=>{selectAccount(personal, accountKey, teamId, runtime, id);refreshSelection(value=>value+1)}} /></div>;
                  })}
                </> : <p>Open {app.label} setup on the web. Once you connect an account, choose each agent’s access here.</p>}
            </section>
          ) : null}
        </div>
        <button className="connected-app-dialog-primary" type="button" onClick={onInstall}>
          <span>{app.connected ? "Manage on web" : app.installLabel}</span>
          <ExternalLink size={15} />
        </button>
    </CreationDialog>
  );
}

function AppIcon({ appId }: { appId: ConnectedAppId }) {
  return (
    <span className={`connected-app-icon app-${appId}`}>
      <img alt="" src={iconSrcForApp(appId)} />
    </span>
  );
}

function appMatchesFilter(app: ConnectedAppCatalogEntry, filter: AppFilter): boolean {
  if (filter === "For agents") return true;
  if (filter === "Featured") return FEATURED_APP_IDS.has(app.id);
  if (filter === "Productivity") return app.category === "Productivity" || app.category === "Chat";
  return app.category === "Developer tools" || app.id === "mcp";
}

function appMatchesSearch(app: ConnectedAppCatalogEntry, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  return [
    app.id,
    app.label,
    app.shortLabel,
    app.category,
    app.description,
    app.providerFamily,
    app.setupSurface,
  ].some((value) => value.toLowerCase().includes(query));
}

function iconSrcForApp(appId: ConnectedAppId): string {
  return connectedAppIconUrl(appId);
}

async function openExternalUrl(url: string): Promise<void> {
  const browser = window.openpond?.browser;
  if (browser) {
    const result = await browser.openExternal({ conversationId: "connected-apps", url });
    if (!result.ok) throw new Error(result.error ?? "Unable to open app setup.");
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function accountSummary(connections: ConnectedAppStatusRow["connections"]): string {
  if (connections.length === 0) return "No active OAuth connection for this setup surface.";
  return connections
    .map((connection) => {
      const account = connection.accountLabel ?? "Connected account";
      return connection.workspaceLabel ? `${account} / ${connection.workspaceLabel}` : account;
    })
    .join(", ");
}
