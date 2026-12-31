import { useState } from "react";
import type { TeamChatMember } from "@openpond/contracts";
import "../../styles/navigation/team-avatars.css";

export function orderTeamMembers(members: readonly TeamChatMember[], currentUserId: string | null) {
  return [...members].sort((left, right) =>
    Number(right.userId === currentUserId) - Number(left.userId === currentUserId)
      || left.name.localeCompare(right.name)
      || left.userId.localeCompare(right.userId),
  );
}

export function MemberAvatar({ member, index }: {
  member: Pick<TeamChatMember, "name"> & Partial<Pick<TeamChatMember, "handle" | "image">>;
  index: number;
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const initials = (member.name.trim() || member.handle || "?")
    .split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]?.toUpperCase() ?? "").join("");
  return (
    <span className="sidebar-team-avatar" data-color-index={index % 5}>
      {member.image && member.image !== failedImage
        ? <img src={member.image} referrerPolicy="no-referrer" alt="" onError={() => setFailedImage(member.image ?? null)} />
        : initials}
    </span>
  );
}
