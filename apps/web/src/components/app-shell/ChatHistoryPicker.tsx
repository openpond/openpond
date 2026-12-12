import { ChevronDown, MessagesSquare } from "lucide-react";
import type { Session } from "@openpond/contracts";
import { DropdownSelect } from "../DropdownSelect";
import { ConversationSourceIcon } from "../sidebar/ConversationSourceIcon";

export function ChatHistoryPicker({ sessions, selected, runningIds, onSelect }: {
  sessions: readonly Session[];
  selected: string | null;
  runningIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
}) {
  const options = sessions.filter(session => !session.systemKind)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map(session => ({ value: session.id, label: session.title || "Untitled chat",
      leadingIcon: <ConversationSourceIcon session={session} showTooltip={false} />,
      trailingIcon: runningIds.has(session.id) ? <span className="chat-picker-running-dot" role="img" aria-label="Running" /> : undefined }));
  const current = options.find(option => option.value === selected);
  return <DropdownSelect className="chat-history-picker" compact compactText floating topLayer searchable
    label="Switch conversation" searchPlaceholder="Search conversations" tooltip={current?.label ?? "Conversations"}
    floatingMenuWidth={420} value={selected ?? ""} options={options} onChange={onSelect}
    triggerContent={<><MessagesSquare size={14} aria-hidden /><ChevronDown size={12} aria-hidden /></>} />;
}
