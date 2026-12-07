import { MoreHorizontal } from "../../icons";
import { WorkspaceCommandMenu } from "../../workspace/ui/WorkspaceFrame";

export type WorkspaceMenuAction = {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
  onSelect: () => void;
};

export function WorkspaceActionMenu({
  label, actions, triggerClassName = "training-icon-button",
}: {
  label: string;
  actions: WorkspaceMenuAction[];
  floating?: boolean;
  triggerClassName?: string;
}) {
  if (!actions.length) return null;
  return <WorkspaceCommandMenu label={label} icon={<MoreHorizontal size={16} />} triggerClassName={triggerClassName}
    actions={actions.map(action => ({
      id: action.id, label: action.label, description: action.description,
      disabled: action.disabled, action: action.onSelect,
    }))} />;
}
