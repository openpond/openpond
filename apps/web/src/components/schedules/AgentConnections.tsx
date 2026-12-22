import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { connectionQueryScope } from "../../lib/query-scope";
import { CirclePlus, RefreshCw, Trash2 } from "lucide-react";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import {
  agentRequest,
  type AgentContext,
  type AgentRead,
  type ConnectedRead,
} from "./work-agent-directory";

type Field = { type?: string; enum?: unknown[]; title?: string };
type Operation = {
  unattendedAllowed?: boolean;
  pickerFields?: string[];
  capability: string;
  label: string;
  revision: string;
  inputSchema?: { required?: string[]; properties?: Record<string, Field> };
};
type Account = {
  id: string;
  name: string;
  provider: string;
  serviceId?: string;
  protocol: ConnectedRead["protocol"];
  operations?: Operation[];
  capabilities: string[];
};
export type Sources = {
  webBaseUrl?: string;
  readVersion?: number;
  maxReads?: number;
  providers?: {
    id: string;
    name: string;
    setupPath: string;
    connected?: boolean;
    ready?: boolean;
    sources?: { connectionId: string; capabilities: string[] }[];
    canConnect?: boolean;
    permission?: string;
  }[];
  connections: Account[];
  projects: { id: string; name: string; repo: string }[];
};
export function useServiceDirectory(
  context: AgentContext | null,
  active: boolean,
) {
  return useQuery({
    queryKey: [
      "agent-reads",
      connectionQueryScope(context?.connection ?? null),
      context?.owner,
    ],
    queryFn: ({ signal }) =>
      agentRequest<Sources>(
        context!,
        "agents/connections",
        undefined,
        undefined,
        signal,
      ),
    enabled: active && !!context,
    refetchOnWindowFocus: "always",
    retry: false,
    gcTime: 0,
  });
}

export function connectionUrl(
  base: string,
  team: string | null,
  id: string,
  agent = false,
  account?: string,
) {
  const url = new URL("/sandboxes/apps", base);
  if (team) url.searchParams.set("teamId", team);
  if (id)
    url.searchParams.set("app", id === "custom" ? "custom" : "service:" + id);
  if (agent) url.searchParams.set("agent", "1");
  if (account) url.searchParams.set("server", account);
  return url.href;
}

type Action = { id: string; label: string };
function inputs(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    /* Incomplete draft */
  }
}
function fieldName(name: string) {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());
}
export function describeRead(read: ConnectedRead & Partial<AgentRead>) {
  const args = inputs(read.arguments);
  const scope =
    args &&
    Object.entries(args)
      .map(
        ([key, value]) =>
          fieldName(key) +
          " " +
          (typeof value === "object" ? JSON.stringify(value) : String(value)),
      )
      .join(", ");
  return [
    read.account,
    read.capability,
    scope || read.arguments,
    read.unattended === false ? "Manual only" : undefined,
  ]
    .filter(Boolean)
    .join(" / ");
}
export function wireRead({
  id,
  connectionId,
  protocol,
  capability,
  revision,
  actionIds,
  unattended,
  arguments: raw,
}: AgentRead) {
  return {
    id,
    connectionId,
    protocol,
    capability,
    revision,
    actionIds,
    unattended,
    arguments: raw,
  };
}
export function asSource(
  read: ConnectedRead,
  sources: Sources,
  actions: Action[],
  id: string,
): AgentRead {
  const account = sources.connections.find(
    (a) => a.id === read.connectionId && read.protocol === a.protocol,
  );
  const op = account?.operations?.find((o) => o.capability === read.capability);
  return {
    ...read,
    id,
    account: account?.name,
    revision: op?.revision ?? "",
    unavailable: !op,
    actionIds: actions.map((a) => a.id),
    unattended: op?.unattendedAllowed !== false,
  };
}
function operation(sources: Sources, read: AgentRead) {
  return sources.connections
    .find((a) => a.id === read.connectionId && a.protocol === read.protocol)
    ?.operations?.find(
      (o) => o.capability === read.capability && o.revision === read.revision,
    );
}
function sourceKey(read: AgentRead) {
  const args = inputs(read.arguments);
  return (
    args &&
    JSON.stringify([
      read.connectionId,
      read.capability,
      Object.entries(args).sort(([a], [b]) => a.localeCompare(b)),
    ])
  );
}
export function validSources(
  reads: AgentRead[],
  actions: Action[],
  sources?: Sources,
) {
  if (!reads.length) return true;
  if (sources?.readVersion !== 1 || reads.length > (sources.maxReads ?? 0))
    return false;
  const keys = new Set<string>();
  return reads.every((read) => {
    const op = operation(sources, read);
    const args = inputs(read.arguments);
    if (
      !op ||
      (read.unattended && op.unattendedAllowed === false) ||
      !args ||
      !read.actionIds.length ||
      read.actionIds.some((id) => !actions.some((a) => a.id === id))
    )
      return false;
    const key = sourceKey(read)!;
    if (keys.has(key)) return false;
    keys.add(key);
    return !op.inputSchema?.required?.some(
      (k) => !Object.hasOwn(args, k) || args[k] === "" || args[k] === null,
    );
  });
}
type Choice = { label: string; value: string; threadTs?: string };
export function ResourcePicker({
  context,
  read,
  field,
  team,
  projectId,
  onPick,
}: {
  context: AgentContext;
  read?: AgentRead;
  field: string;
  team?: string;
  projectId?: string;
  onPick(value: Choice): void;
}) {
  const [query, search] = useState("");
  const [options, show] = useState<Choice[]>([]);
  const [loading, busy] = useState(false);
  const toast = useAppToast();
  const slack = read?.capability.startsWith("slack.");
  async function lookup() {
    busy(true);
    show([]);
    try {
      const request = read
        ? {
            action: "resources",
            connectionId: read.connectionId,
            capability: read.capability,
            revision: read.revision,
            field,
            query,
            teamIdFilter: team,
          }
        : { action: "pulls", projectId };
      const { resources } = await agentRequest<{ resources: Choice[] }>(
        context,
        "agents/connections",
        request,
      );
      if (!resources.length)
        toast?.("No matching resources on this account.", "info");
      show(resources);
    } catch {
      toast?.(
        slack
          ? "Check channel membership and paste a Slack link from this workspace."
          : "Check the account permissions and required fields, then try again.",
        "error",
      );
    } finally {
      busy(false);
    }
  }
  return (
    <>
      {read && (
        <input
          type="search"
          disabled={loading}
          aria-label={"Find " + fieldName(field)}
          placeholder={
            slack ? "Channel name or Slack link" : "Search this account"
          }
          value={query}
          onChange={(e) => {
            search(e.target.value);
            show([]);
          }}
        />
      )}
      <button
        type="button"
        className="agent-inline-action"
        disabled={loading}
        onClick={() => void lookup()}
      >
        {loading
          ? "Searching…"
          : projectId
            ? "Browse open pull requests"
            : "Find " + fieldName(field)}
      </button>
      {options.length > 0 && (
        <DropdownSelect
          searchable
          floating
          topLayer
          label={"Select " + fieldName(field)}
          value=""
          options={[{ value: "", label: "Choose a result" }, ...options]}
          onChange={(id) => {
            const option = options.find((o) => o.value === id);
            if (option) onPick(option);
          }}
        />
      )}
    </>
  );
}
function SourceInputs({
  context,
  op,
  read,
  change,
}: {
  context: AgentContext;
  op: Operation;
  read: AgentRead;
  change(value: string): void;
}) {
  const args = inputs(read.arguments);
  const properties = op.inputSchema?.properties;
  const simple =
    properties &&
    Object.values(properties).every(
      (f) =>
        f && ["integer", "number", "string", "boolean"].includes(f.type ?? ""),
    );
  const [advanced, toggle] = useState(!simple || !args);
  function set(name: string, value: unknown) {
    change(
      JSON.stringify({ ...args, [name]: value === "" ? undefined : value }),
    );
  }
  return (
    <>
      {simple &&
        args &&
        !advanced &&
        Object.entries(properties).map(([name, f]) => {
          const label =
            (f.title || fieldName(name)) +
            (op.inputSchema?.required?.includes(name) ? "" : " (optional)");
          const options = f.type === "boolean" ? [true, false] : f.enum;
          const value = String(args[name] ?? "");
          if (options?.length)
            return (
              <DropdownSelect
                key={name}
                label={label}
                value={value}
                floating
                topLayer
                options={[
                  { value: "", label: "Choose" },
                  ...options.map((v) => ({
                    label: String(v),
                    value: String(v),
                  })),
                ]}
                onChange={(v) =>
                  set(
                    name,
                    options.find((o) => String(o) === v),
                  )
                }
              />
            );
          const number = f.type !== "string";
          return (
            <div key={name} className="agent-source">
              {op.pickerFields?.includes(name) && (
                <ResourcePicker
                  key={read.id + name + String(args.teamId ?? "")}
                  context={context}
                  read={read}
                  field={name}
                  team={
                    typeof args.teamId === "string" ? args.teamId : undefined
                  }
                  onPick={(option) =>
                    change(
                      JSON.stringify({
                        ...args,
                        [name]: option.value,
                        ...(name === "teamId"
                          ? {
                              channelId: undefined,
                              projectId: undefined,
                              cycleId: undefined,
                            }
                          : {}),
                        ...(read.capability === "slack.thread.read"
                          ? { threadTs: option.threadTs }
                          : {}),
                      }),
                    )
                  }
                />
              )}
              <label className="scheduled-field">
                <span>{label}</span>
                <input
                  placeholder={name === "range" ? "Sheet1!A1:D20" : undefined}
                  value={value}
                  type={number ? "number" : "text"}
                  step={f.type === "integer" ? 1 : "any"}
                  onChange={(e) =>
                    set(
                      name,
                      number && e.target.value !== ""
                        ? Number(e.target.value)
                        : e.target.value,
                    )
                  }
                />
              </label>
            </div>
          );
        })}
      {simple && (
        <button
          type="button"
          className="agent-inline-action"
          disabled={advanced && !args}
          onClick={() => toggle(!advanced)}
        >
          {advanced ? "Use form" : "Advanced inputs"}
        </button>
      )}
      {advanced && (
        <label className="scheduled-field">
          <span>Advanced inputs (JSON, no credentials)</span>
          <textarea
            rows={3}
            maxLength={16384}
            value={read.arguments}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      )}
    </>
  );
}
export function AgentConnections({
  sources,
  context,
  actions,
  suggestions,
  reads,
  change,
  refresh,
  onService,
}: {
  sources: Sources;
  context: AgentContext;
  actions: Action[];
  suggestions?: string[];
  reads: AgentRead[];
  change(reads: AgentRead[]): void;
  refresh(): void;
  onService(id: string): void;
}) {
  const toast = useAppToast();
  const [editing, edit] = useState<string>();
  const [provider, choose] = useState("");
  const [accountId, select] = useState("");
  const rank = (id: string) => {
    const index = suggestions?.indexOf(id) ?? -1;
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  const providers = [...(sources.providers ?? [])].sort(
    (a, b) =>
      Number(!!b.connected) - Number(!!a.connected) ||
      rank(a.id) - rank(b.id) ||
      a.name.localeCompare(b.name),
  );
  const app = providers.find((p) => p.id === provider);
  const accounts = sources.connections.filter(
    (c) =>
      app?.sources?.some((s) => s.connectionId === c.id) ??
      (c.serviceId ?? c.provider) === provider,
  );
  const selected =
    accounts.find((c) => c.id === accountId) ??
    (!accountId && accounts.length === 1 ? accounts[0] : undefined);
  const approved = app?.sources?.find((s) => s.connectionId === selected?.id);
  const operations = (selected?.operations ?? []).filter(
    (op) => !approved || approved.capabilities.includes(op.capability),
  );
  const available = reads.length < (sources.maxReads ?? 0);
  async function connect(id: string, account?: string) {
    try {
      if (!sources.webBaseUrl)
        throw new Error("Update desktop to connect from this agent.");
      const url = new URL(
        connectionUrl(
          sources.webBaseUrl,
          context.owner.teamId,
          id,
          true,
          account,
        ),
      );
      const browser = window.openpond?.browser;
      if (!browser?.openExternal)
        window.open(url.href, "_blank", "noopener,noreferrer");
      else if (
        !(
          await browser.openExternal({
            conversationId: "connected-apps",
            url: url.href,
          })
        ).ok
      )
        throw new Error("Could not open Connections.");
    } catch (error) {
      toast?.(
        error instanceof Error ? error.message : "Could not open Connections.",
        "error",
      );
    }
  }
  function pick(id: string) {
    const matching = sources.connections.filter(
      (c) => (c.serviceId ?? c.provider) === id,
    );
    choose(id);
    onService(id);
    select("");
    const item = providers.find((p) => p.id === id);
    if (item?.canConnect && !item.connected && !matching.length)
      void connect(id);
  }
  function add(capability: string) {
    const op = selected?.operations?.find((o) => o.capability === capability);
    if (!op || !selected || !available) return;
    const item: AgentRead = {
      id: crypto.randomUUID(),
      connectionId: selected.id,
      capability,
      revision: op.revision,
      protocol: selected.protocol,
      account: selected.name,
      arguments: JSON.stringify({
        ...(op.pickerFields && op.inputSchema?.properties?.days
          ? { days: 7 }
          : {}),
        ...(op.pickerFields && op.inputSchema?.properties?.limit
          ? { limit: capability === "gmail.label.threads" ? 5 : 20 }
          : {}),
      }),
      actionIds: [
        actions.find(
          (a) =>
            a.id === "reviewPipeline" &&
            ["hubspot.pipeline.deals", "slack.channel.history"].includes(
              capability,
            ),
        )?.id ??
          actions[0]?.id ??
          "run",
      ],
      unattended: false,
    };
    change([...reads, item]);
    edit(item.id);
    select("");
    choose("");
    onService("");
  }
  return (
    <>
      {reads.map((read) => {
        const op = operation(sources, read);
        const current = sources.connections.find(
          (c) => c.id === read.connectionId,
        );
        const update = (patch: Partial<AgentRead>) =>
          change(
            reads.map((r) =>
              r.id === read.id ? { ...r, ...patch, unavailable: !op } : r,
            ),
          );
        const duplicate = reads.find(
          (r) =>
            r.id !== read.id &&
            sourceKey(r) !== undefined &&
            sourceKey(r) === sourceKey(read),
        );
        const ready = !duplicate && validSources([read], actions, sources);
        return (
          <div key={read.id} className="agent-source">
            <button
              type="button"
              className="agent-action-row"
              aria-expanded={editing === read.id}
              onClick={() => edit(editing === read.id ? undefined : read.id)}
            >
              <b aria-hidden="true">
                {(current?.provider ?? read.account ?? "M")
                  .slice(0, 1)
                  .toUpperCase()}
              </b>
              <span>
                {op?.label ?? read.capability}
                <small>
                  {read.account} /{" "}
                  {ready ? "Ready" : op ? "Review changes" : "Reconnect"}
                </small>
                <small>
                  {actions
                    .filter((a) => read.actionIds.includes(a.id))
                    .map((a) => a.label)
                    .join(", ")}
                </small>
              </span>
            </button>
            {editing === read.id && (
              <>
                {duplicate && (
                  <button
                    type="button"
                    className="agent-inline-action"
                    onClick={() => {
                      const merged = {
                        ...duplicate,
                        actionIds: [
                          ...new Set([
                            ...duplicate.actionIds,
                            ...read.actionIds,
                          ]),
                        ],
                        unattended: read.unattended && duplicate.unattended,
                      };
                      change(
                        reads
                          .filter((r) => r.id !== read.id)
                          .map((r) => (r.id === merged.id ? merged : r)),
                      );
                      edit(merged.id);
                    }}
                  >
                    Merge actions on duplicate source
                  </button>
                )}
                {op ? (
                  <SourceInputs
                    context={context}
                    op={op}
                    read={read}
                    change={(value) => update({ arguments: value })}
                  />
                ) : (
                  <button
                    type="button"
                    className="agent-inline-action"
                    onClick={() =>
                      void connect(
                        current?.serviceId ??
                          (read.protocol === "mcp"
                            ? ""
                            : read.capability.split(".")[0]!),
                        current?.protocol === "mcp" ? current.id : undefined,
                      )
                    }
                  >
                    Reconnect
                  </button>
                )}
                {actions.map((a) => (
                  <label key={a.id}>
                    <input
                      type="checkbox"
                      checked={read.actionIds.includes(a.id)}
                      onChange={(e) =>
                        update({
                          actionIds: e.target.checked
                            ? [...read.actionIds, a.id]
                            : read.actionIds.filter((id) => id !== a.id),
                        })
                      }
                    />{" "}
                    {a.label}
                  </label>
                ))}
                {actions.length > 1 && (
                  <button
                    type="button"
                    className="agent-inline-action"
                    onClick={() =>
                      update({ actionIds: actions.map((a) => a.id) })
                    }
                  >
                    All current actions
                  </button>
                )}
                <label>
                  <input
                    type="checkbox"
                    disabled={
                      !read.unattended && op?.unattendedAllowed === false
                    }
                    checked={read.unattended}
                    onChange={(e) => update({ unattended: e.target.checked })}
                  />{" "}
                  {op?.unattendedAllowed === false
                    ? "Manual only. Clear scheduled access to continue."
                    : "Allow scheduled and event runs"}
                </label>
                <small>{describeRead(read)}</small>
                <button
                  type="button"
                  className="agent-inline-action"
                  disabled={!ready}
                  onClick={() => edit(undefined)}
                >
                  Done
                </button>
                <button
                  type="button"
                  className="agent-inline-action"
                  onClick={() => {
                    change(reads.filter((r) => r.id !== read.id));
                    edit(undefined);
                  }}
                >
                  <Trash2 size={14} />
                  Remove from agent
                </button>
              </>
            )}
          </div>
        );
      })}
      {!validSources(reads, actions, sources) && (
        <small>
          Choose a resource and at least one action for each source.
        </small>
      )}
      {available && (
        <>
          <DropdownSelect
            label="Connections"
            searchable
            floating
            topLayer
            value={provider}
            options={[
              { value: "", label: "Choose a connection" },
              ...providers.map((p) => ({
                value: p.id,
                label: p.name,
                description: [
                  p.connected
                    ? p.ready === false
                      ? "Review access"
                      : "Connected"
                    : "Connect",
                  p.permission,
                ]
                  .filter(Boolean)
                  .join(" / "),
              })),
            ]}
            onChange={pick}
          />
          {accounts.length > 1 && (
            <DropdownSelect
              label="Account"
              searchable
              floating
              topLayer
              value={selected?.id ?? ""}
              options={[
                { value: "", label: "Choose account" },
                ...accounts.map((a) => ({
                  value: a.id,
                  label: a.name,
                  description:
                    a.operations?.map((o) => o.label).join(", ") ||
                    "Review access",
                })),
              ]}
              onChange={select}
            />
          )}
          {selected && operations.length > 0 && (
            <DropdownSelect
              label="Choose source"
              searchable
              floating
              topLayer
              value=""
              options={[
                { value: "", label: "Choose a read" },
                ...operations.map((o) => ({
                  value: o.capability,
                  label: o.label,
                })),
              ]}
              onChange={add}
            />
          )}
          {app && <small>{app.permission}</small>}
          {selected && accounts.length === 1 && selected.name !== app?.name && (
            <small>{selected.name}</small>
          )}
          {selected?.protocol === "mcp" && (
            <button
              type="button"
              className="agent-inline-action"
              onClick={() => void connect(provider, selected.id)}
            >
              {selected.capabilities.length
                ? "Manage " + app?.name
                : "Choose tools"}
            </button>
          )}
          {app?.canConnect && selected?.protocol !== "mcp" && (
            <button
              type="button"
              className="agent-inline-action"
              onClick={() => void connect(selected?.serviceId ?? provider)}
            >
              {app.connected ? "Manage" : "Connect"} {app.name}
            </button>
          )}
          <button
            type="button"
            className="agent-inline-action"
            onClick={() => void connect("custom")}
          >
            <CirclePlus size={14} /> Add custom MCP server
          </button>
        </>
      )}
      <button type="button" className="agent-inline-action" onClick={refresh}>
        <RefreshCw size={14} />
        Refresh accounts
      </button>
    </>
  );
}
