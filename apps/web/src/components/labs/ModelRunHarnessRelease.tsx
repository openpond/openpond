import { useQuery } from "@tanstack/react-query";
import type { ModelProjectTrainingSetup } from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { DropdownSelect } from "../DropdownSelect";

export function ModelRunHarnessRelease({ connection, value, disabled, onChange }: {
  connection: ClientConnection | null;
  value: ModelProjectTrainingSetup["harnessRelease"];
  disabled: boolean;
  onChange: (release: ModelProjectTrainingSetup["harnessRelease"]) => void;
}) {
  const releases = useQuery({
    queryKey: ["training-harness-releases", connectionQueryScope(connection)],
    enabled: Boolean(connection),
    queryFn: ({ signal }) => api.trainingHarnessReleases(connection!, signal),
  });
  useErrorToast(releases.error);
  const items = releases.data ?? [];
  const selected = value?.contentHash ?? "";
  return <div className="model-build-field">
    <span>Training Harness release</span>
    <DropdownSelect label="Training Harness release" searchable value={selected}
      disabled={disabled || !connection} options={[
        { value: "", label: "Use the Taskset’s Harness" },
        ...(value && !items.some(item => item.contentHash === selected)
          ? [{ value: selected, label: `${value.id}, ${selected.slice(0, 12)}` }] : []),
        ...items.map(item => ({ value: item.contentHash, label: `${item.workspaceName}, ${item.contentHash.slice(0, 12)}` })),
      ]} onChange={hash => {
        if (!hash) onChange(null);
        else {
          const item = items.find(release => release.contentHash === hash);
          if (item) onChange({ id: item.id, contentHash: item.contentHash });
        }
      }} />
    {releases.isError ? <button type="button" className="training-button secondary"
      onClick={() => void releases.refetch()}>Retry releases</button> : null}
    <small className="training-muted">Sync this model to publish its selected release to OpenPond Managed.</small>
  </div>;
}
