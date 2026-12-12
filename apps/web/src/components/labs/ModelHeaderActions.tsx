import type { ComponentType } from "react";
import { FlaskConical, History, MoreHorizontal, Network, Plus, RefreshCw } from "../icons";
import { WorkspaceCommandMenu, type ToolbarAction } from "../workspace/ui/WorkspaceFrame";

type ModelView = { id: string; label: string; Icon: ComponentType<{ size?: number }> };

/**
 * Model page header controls. The page's main action is labelled, the two views people jump between most stay as
 * icons, and creation, sync and the less frequent views sit in the overflow menu so the header stays on one row.
 */
export function ModelHeaderActions({ canExperiment, hosted, syncDisabled, syncing, views, onCreateModel, onNewExperiment, onSync,
  onOpenVersions, onOpenArchitecture, onOpenView }: {
  canExperiment: boolean;
  hosted: boolean;
  syncDisabled: boolean;
  syncing: boolean;
  views: ModelView[];
  onCreateModel?: () => void;
  onNewExperiment: () => void;
  onSync: () => void;
  onOpenVersions?: () => void;
  onOpenArchitecture?: () => void;
  onOpenView: (id: string) => void;
}) {
  const syncLabel = syncing ? "Syncing…" : hosted ? "Sync project" : "Connect to hosted Team";
  const overflow: ToolbarAction[] = [
    ...(onCreateModel ? [{ id: "new-model", label: "New model", icon: <Plus size={15} />, action: onCreateModel }] : []),
    { id: "sync", label: syncLabel, icon: <RefreshCw size={15} />, disabled: syncDisabled, action: onSync },
    ...views.map(({ id, label, Icon }) => ({ id, label, icon: <Icon size={15} />, action: () => onOpenView(id) })),
  ];
  return <>
    <button type="button" className="training-button secondary model-header-primary" disabled={!canExperiment} onClick={onNewExperiment}>
      <FlaskConical size={14} aria-hidden /> New experiment
    </button>
    {onOpenVersions && <button type="button" className="training-icon-button" title="Versions" aria-label="Versions" onClick={onOpenVersions}>
      <History size={16} aria-hidden />
    </button>}
    {onOpenArchitecture && <button type="button" className="training-icon-button" title="Architecture" aria-label="Architecture" onClick={onOpenArchitecture}>
      <Network size={16} aria-hidden />
    </button>}
    <WorkspaceCommandMenu label="More model actions" icon={<MoreHorizontal size={16} />} actions={overflow} />
  </>;
}
