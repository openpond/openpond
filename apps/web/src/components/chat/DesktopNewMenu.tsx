import { createContext, useContext, useState } from "react";
import type { SessionResourceDraftKind } from "@openpond/contracts/requests";
import type { ResourceSetupCandidate } from "../../lib/resource-setup-prompt";
import { DropdownSelect } from "../DropdownSelect";
import { AppDialog } from "../dialogs/AppDialog";
import { Boxes, ChevronDown, FileSpreadsheet, Shield, SquarePen, Target } from "../startup-icons";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import "./desktop-new-menu.css";

export type DesktopNewKind = "chat" | SessionResourceDraftKind;

export const DesktopNewContext = createContext<{
  managedAvailable: boolean;
  destinationName?: string;
  destinationId?: string;
  chooseDestination?: {
    choices: { id: string; name: string; ownerScope: "personal" | "workspace" }[];
    select(id: string): void;
  };
  create(kind: DesktopNewKind, candidate?: ResourceSetupCandidate): void;
  renameResourceDraft?(sessionId: string, name: string): void;
} | null>(null);

const entries = [
  { kind: "model", label: "Model", Icon: Boxes },
  { kind: "benchmark", label: "Benchmark", Icon: Target },
  { kind: "dataset", label: "Dataset", Icon: FileSpreadsheet },
  { kind: "grader", label: "Grader", Icon: Shield },
] as const;

export function DesktopNewMenu() {
  const action = useContext(DesktopNewContext);
  const [selecting, setSelecting] = useState(false);
  if (!action) return null;
  const destination = action.chooseDestination;
  return <>
    <div className="desktop-new-split" role="group" aria-label="New">
      <button type="button" className="titlebar-icon desktop-new-chat app-tooltip" aria-label="New chat"
        data-tooltip="New chat" data-tooltip-placement="bottom" onClick={() => action.create("chat")}>
        <SquarePen size={16} aria-hidden />
      </button>
      <WorkspaceCommandMenu label="New Model, Benchmark, Dataset or Grader" icon={<ChevronDown size={13} />}
        triggerClassName="desktop-new-more"
        actions={[
          ...entries.map(({ kind, label, Icon }) => ({
            id: kind, label, icon: <Icon />, action: () => action.create(kind),
            section: action.destinationName ? `New in ${action.destinationName}` : "New",
          })),
          ...(destination?.choices.length ? [{
            id: "destination", label: "Change project…", action: () => setSelecting(true), section: "Project",
          }] : []),
        ]} />
    </div>
    {selecting && destination?.choices.length ? <AppDialog ariaLabel="Choose project destination"
      className="training-dialog" onClose={() => setSelecting(false)}>
      <h2>Project destination for new resources</h2>
      <DropdownSelect label="Project destination" floating topLayer
        value={action.destinationId ?? ""}
        options={destination.choices.map(project => ({ value: project.id, label: project.name,
          description: project.ownerScope === "personal" ? "Personal" : "Shared with workspace" }))}
        onChange={id => { destination.select(id); setSelecting(false); }} />
    </AppDialog> : null}
  </>;
}
