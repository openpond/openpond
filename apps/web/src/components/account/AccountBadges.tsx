import { AvatarContent } from "../navigation/MemberAvatar";

export function AccountAvatar({ handle, image }: { handle: string | null | undefined; image: string | null | undefined }) {
  return (
    <div className="account-avatar" aria-hidden="true">
      <AvatarContent name={handle?.trim() || "+"} image={image} />
    </div>
  );
}

export function AccountStateBadge({ state, label }: { state: string; label?: string }) {
  return <span className={`account-state ${state}`}>{label ?? state.replace("_", " ")}</span>;
}
