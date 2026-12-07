import { createContext, useContext } from "react";
import type { SessionResourceDraftKind } from "@openpond/contracts/requests";
import type { ResourceSetupCandidate } from "../../lib/resource-setup-prompt";
import { Boxes, FileSpreadsheet, MessageSquare, Plus, Shield, Target } from "../icons";
import { WorkspaceCommandMenu } from "../workspace/ui/WorkspaceFrame";
import "./desktop-new-menu.css";

export type DesktopNewKind = "chat" | SessionResourceDraftKind;

export const DesktopNewContext = createContext<{
  managedAvailable: boolean;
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
  if (!action) return null;
  return <WorkspaceCommandMenu label="New" showLabel icon={<Plus />} triggerClassName="desktop-new-trigger"
    actions={entries.map(({ kind, label, Icon }) => ({
      id: kind, label, icon: <Icon />, action: () => action.create(kind),
    }))} />;
}
