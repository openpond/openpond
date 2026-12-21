import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { Globe2, ListChecks, MessageSquare } from "../icons";
import "../../styles/collaboration/collaboration-tabs.css";

type Section = "team" | "tasks" | "community";

export function CollaborationTabs({ onSelect, view, tasksEnabled }: {
  onSelect: (view: Section) => void;
  view: Section;
  tasksEnabled: boolean;
}) {
  return (
    <WorkspaceTabs<Section> label="Collaboration" className="collaboration-tabs" value={view} onSelect={onSelect}
      tabs={[
        { value: "team", label: "Team chat", icon: <MessageSquare size={15} /> },
        ...(tasksEnabled ? [{ value: "tasks" as const, label: "Tasks", icon: <ListChecks size={15} /> }] : []),
        { value: "community", label: "Communities", icon: <Globe2 size={15} /> },
      ]} />
  );
}
