import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import { Globe2, ListChecks, MessageSquare, Users } from "../icons";
import "../../styles/collaboration/collaboration-tabs.css";

type Section = "overview" | "team" | "tasks" | "community";

export function CollaborationTabs({ onSelect, view, tasksEnabled, messagesEnabled }: {
  onSelect: (view: Section) => void;
  view: Section;
  tasksEnabled: boolean;
  messagesEnabled: boolean;
}) {
  return (
    <WorkspaceTabs<Section> label="Collaboration" className="collaboration-tabs" value={view} onSelect={onSelect}
      tabs={[
        { value: "overview", label: "Team", icon: <Users size={15} /> },
        ...(messagesEnabled ? [{ value: "team" as const, label: "Messages", icon: <MessageSquare size={15} /> }] : []),
        ...(tasksEnabled ? [{ value: "tasks" as const, label: "Tasks", icon: <ListChecks size={15} /> }] : []),
        { value: "community", label: "Communities", icon: <Globe2 size={15} /> },
      ]} />
  );
}
