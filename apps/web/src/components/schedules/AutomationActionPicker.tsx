import { useQuery } from "@tanstack/react-query";
import type { AutomationActionPin } from "@openpond/contracts";
import { api, type AutomationOwner, type ClientConnection } from "../../api";
import { localAutomationDrafts } from "../../api/local-automation-drafts";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { DropdownSelect } from "../DropdownSelect";

export function useAutomationActions(connection: ClientConnection, active: boolean, owner: AutomationOwner | null,
  source: string, pins: AutomationActionPin[]) {
  const catalog = useQuery({
    queryKey: ["automation-actions", connectionQueryScope(connection), owner, owner ? null : source],
    enabled: active, retry: false, gcTime: 0,
    queryFn: ({ signal }) => owner ? api.automationActions(connection, owner, signal)
      : localAutomationDrafts.actions(connection, source, signal),
  });
  useErrorToast(catalog.error, { enabled: active, prefix: "Available actions" });
  const available = catalog.data?.actions ?? [];
  const choices = available.filter(item => !pins.some(pin => pin.actionName === item.actionName));
  const stale = pins.some(pin => !available.some(item => item.actionName === pin.actionName &&
    item.agentId === pin.agentId && item.snapshotId === pin.snapshotId));
  return { pins, choices, stale, cloud: !!owner, loading: catalog.isLoading, failed: catalog.isError,
    retry: () => void catalog.refetch() };
}

export function AutomationActionPicker({ catalog, change, disabled }: {
  catalog: ReturnType<typeof useAutomationActions>;
  change(pins: AutomationActionPin[]): void;
  disabled: boolean;
}) {
  const { pins, choices, cloud, loading, failed, stale } = catalog;
  return <div className="automation-action-picker">
    <div className="scheduled-field">
      <span>Available tools</span>
      <DropdownSelect label="Available tools" searchable floating topLayer value="" disabled={disabled || !choices.length || pins.length >= 8}
        options={[{ value: "", label: loading ? "Loading actions…" : choices.length ? "Attach an action" :
          failed || stale ? "Actions unavailable" : pins.length ? "All actions attached" : "No available actions" },
          ...choices.map((item, index) => ({ value: String(index), label: item.actionName + " (" + item.agentName + ")" }))]}
        onChange={value => {
          const item = choices[Number(value)];
          if (value && item) change([...pins, { agentId: item.agentId, snapshotId: item.snapshotId, actionName: item.actionName }]);
        }} />
    </div>
    {failed && <button type="button" className="training-button secondary" disabled={disabled} onClick={catalog.retry}>Retry actions</button>}
    {pins.map(pin => <div className="scheduled-detail-actions" key={pin.actionName}>
      <code>{pin.actionName}</code>
      <button type="button" disabled={disabled} aria-label={"Remove " + pin.actionName} onClick={() => change(pins.filter(item => item !== pin))}>Remove</button>
    </div>)}
    {pins.length > 0 && <p>Use the action name in your prompt. {cloud ? "Work can run attached actions in the cloud." :
      "Previews and scheduled runs can execute these actions on this computer."}</p>}
  </div>;
}
