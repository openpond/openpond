import { useContext } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, MessagesSquare } from "lucide-react";
import type { Session } from "@openpond/contracts";
import { DropdownSelect } from "../DropdownSelect";
import { ConversationSourceIcon } from "../sidebar/ConversationSourceIcon";
import { WorkspaceDockHeaderContext } from "../workspace/dock/workspace-dock-context";

export function ChatHistoryPicker({ sessions, selected, onSelect }: {
  sessions: readonly Session[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const header = useContext(WorkspaceDockHeaderContext);
  if (!header) return null;
  const options = sessions.filter(session => !session.systemKind)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map(session => ({ value: session.id, label: session.title || "Untitled chat",
      leadingIcon: <ConversationSourceIcon session={session} showTooltip={false} /> }));
  const current = options.find(option => option.value === selected);
  return createPortal(<DropdownSelect className="chat-history-picker" compact compactText floating topLayer searchable
    label="Switch conversation" searchPlaceholder="Search conversations" tooltip={current?.label ?? "Conversations"}
    floatingMenuWidth={420} value={selected ?? ""} options={options} onChange={onSelect}
    triggerContent={<>{current?.leadingIcon ?? <MessagesSquare size={14} aria-hidden />}<ChevronDown size={12} aria-hidden /></>} />, header);
}
