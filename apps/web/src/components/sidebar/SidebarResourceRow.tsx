import { Children, useState, type ReactNode } from "react";
import { ChartColumnStacked, ChevronDown, ChevronRight } from "../icons";
import { SidebarTaskProjectGroup } from "./SidebarTaskProjectGroup";
import { WorkspaceActionMenu } from "../labs/workspace/WorkspaceActionMenu";

export function SidebarResourceRow({ groupKey, name, onOpen, onOpenSetup, onBrowse, selected = false, children }: {
  groupKey: string;
  name: string;
  onOpen(): void;
  onOpenSetup(): void;
  onBrowse(): void;
  selected?: boolean;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasChats = Children.count(children) > 0;
  const toggle = () => setExpanded(current => !current);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <SidebarTaskProjectGroup
      expanded={expanded}
      groupKey={groupKey}
      kind="project"
      label={name}
      icon={<ChartColumnStacked size={14} />}
      onOpen={hasChats ? undefined : onOpen}
      onToggle={hasChats ? toggle : undefined}
      selected={selected}
      showInlineCaret={false}
      actions={<>
        {hasChats ? <button type="button" className="sidebar-row-action"
          aria-label={`${expanded ? "Collapse" : "Expand"} ${name} chats`}
          aria-expanded={expanded} onClick={toggle}>
          <Chevron size={13} aria-hidden="true" />
        </button> : null}
        <WorkspaceActionMenu floating triggerClassName="sidebar-row-action" label={`Actions for ${name}`} actions={[
          { id: "setup", label: "Open benchmark setup", onSelect: onOpenSetup },
          { id: "benchmarks", label: "View benchmarks", onSelect: onBrowse },
        ]} />
      </>}
    >
      {children}
    </SidebarTaskProjectGroup>
  );
}
