import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import type { AppView } from "../../lib/app-models";
import { Globe2 } from "../icons";
import "../../styles/collaboration/collaboration-tabs.css";

export function CollaborationTabs({
  onSelect,
  view,
}: {
  onSelect: (view: "team" | "community") => void;
  view: Extract<AppView, "team" | "community">;
}) {
  return (
    <WorkspaceTabs label="Collaboration" className="collaboration-tabs" value={view} onSelect={onSelect}
      tabs={[{ value: "team", label: "Team chat" }, { value: "community", label: "Communities", icon: <Globe2 size={15} /> }]} />
  );
}
