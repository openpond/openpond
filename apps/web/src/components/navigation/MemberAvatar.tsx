import { createContext, useContext, useState } from "react";
import type { AccountState, TeamChatMember } from "@openpond/contracts";
import "../../styles/navigation/team-avatars.css";

export function orderTeamMembers(members: readonly TeamChatMember[], currentUserId: string | null) {
  return [...members].sort((left, right) =>
    Number(right.userId === currentUserId) - Number(left.userId === currentUserId)
      || left.name.localeCompare(right.name)
      || left.userId.localeCompare(right.userId),
  );
}

// The account endpoint can return a protected image URL. Keep authenticated
// roster bytes scoped to the active viewer instead of copying them into cache.
export const ViewerPhoto = createContext<Pick<TeamChatMember, "userId" | "image"> | null>(null);

export function useViewerImage(account: AccountState | null | undefined) {
  const viewer = useContext(ViewerPhoto);
  if (account?.state !== "signed_in") return null;
  if (viewer && viewer.userId === account.profile?.id) return viewer.image;
  return account.profile ? account.profile.image : account.avatarUrl;
}

type AvatarProps = Pick<TeamChatMember, "name"> & Partial<Pick<TeamChatMember, "handle" | "image">>;

function Photo({ src, initials }: { src: string; initials: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? initials : (
    <img src={src} referrerPolicy="no-referrer" alt="" onError={() => setFailed(true)} />
  );
}

export function AvatarContent({ name, handle, image }: AvatarProps) {
  const initials = (name.trim() || handle?.trim().replace(/^@/, "") || "?")
    .split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]?.toUpperCase() ?? "").join("");
  const src = image?.trim();
  // A changed source discards both the old pixels and its load/error state.
  return src ? <Photo key={src} src={src} initials={initials} /> : initials;
}

export function MemberAvatar({ member, index }: { member: AvatarProps; index: number }) {
  return (
    <span className="sidebar-team-avatar" data-color-index={index % 5} aria-hidden="true">
      <AvatarContent name={member.name} handle={member.handle} image={member.image} />
    </span>
  );
}
