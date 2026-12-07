import { createContext, useContext, useState } from "react";
import type { SessionResourceDraftKind } from "@openpond/contracts/requests";
import type { ResourceSetupCandidate } from "../../lib/resource-setup-prompt";
import { DropdownSelect } from "../DropdownSelect";
import { AppDialog } from "../dialogs/AppDialog";
import { Boxes, FileSpreadsheet, MessageSquare, Plus, Shield, Target } from "../icons";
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
  { kind: "chat", label: "Chat", Icon: MessageSquare },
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
    <WorkspaceCommandMenu label="New" showLabel icon={<Plus />} triggerClassName="desktop-new-trigger"
      actions={[
        ...entries.map(({ kind, label, Icon }) => ({
          id: kind, label, icon: <Icon />, action: () => action.create(kind),
          description: kind !== "chat" && action.destinationName ? `In ${action.destinationName}` : undefined,
        })),
        ...(destination?.choices.length ? [{
          id: "destination", label: "Change project destination", action: () => setSelecting(true),
        }] : []),
      ]} />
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
