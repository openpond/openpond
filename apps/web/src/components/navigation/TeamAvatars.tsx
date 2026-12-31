import { MemberAvatar, orderTeamMembers } from "./MemberAvatar";
import type { TeamChatMember } from "@openpond/contracts";
import { DropdownSelect } from "../DropdownSelect";

export function TeamAvatars({
  members,
  currentUserId,
  teamName,
  onOpenDm,
}: {
  members: TeamChatMember[];
  currentUserId: string | null;
  teamName: string;
  onOpenDm: (userId: string) => void;
}) {
  if (!members.length) return null;
  const orderedMembers = orderTeamMembers(members, currentUserId);
  const remaining = Math.max(0, members.length - 3);
  return (
    <DropdownSelect
      className="sidebar-team-avatars"
      compact
      floating
      floatingMenuWidth={240}
      floatingMenuMaxHeight={228}
      openOnHover
      label={`${teamName} team members`}
      value=""
      triggerContent={
        <span className="sidebar-team-avatar-stack" aria-hidden="true">
          {orderedMembers.slice(0, 3).map((member, index) => (
            <MemberAvatar key={member.userId} member={member} index={index} />
          ))}
          {remaining > 0 ? <span className="sidebar-team-avatar-more">+{remaining}</span> : null}
        </span>
      }
      options={orderedMembers.map((member, index) => ({
        leadingIcon: <MemberAvatar member={member} index={index} />,
        value: member.userId,
        label: member.userId === currentUserId ? `${member.name} (you)` : member.name,
        description: member.userId === currentUserId
          ? "You"
          : member.handle ? `@${member.handle.replace(/^@/, "")}, Message` : "Message",
        disabled: member.userId === currentUserId,
      }))}
      onChange={(userId) => {
        if (userId !== currentUserId && members.some((member) => member.userId === userId)) {
          onOpenDm(userId);
        }
      }}
    />
  );
}
