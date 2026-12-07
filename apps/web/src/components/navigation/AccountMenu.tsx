import { useEffect, useMemo, useRef, useState } from "react";
import { ChartColumnStacked, ChevronDown, Power, Settings, Shapes, UserRound } from "../icons";
import type { AccountState } from "@openpond/contracts";
import type { OpenPondOrganization } from "../../lib/organization-types";
import { personalModelWorkspaceId } from "../../lib/hosted-model-scope";
import { AccountHelpSubmenu } from "./AccountHelpSubmenu";
import { DesktopUpdateMenu } from "./DesktopUpdateMenu";
import { DropdownSelect } from "../DropdownSelect";
import { AppearanceMenuItem } from "./AppearanceMenuItem";

type AccountMenuProps = {
  account: AccountState | null;
  open: boolean;
  organizations: readonly OpenPondOrganization[];
  selectedTeamId: string | null;
  onOpenChange: (open: boolean) => void;
  onOpenActivity?: () => void;
  onOpenSettings: () => void;
  onOpenWalkthroughs: () => void;
  walkthroughsActive: boolean;
  onSelectTeam?: (teamId: string | null) => Promise<void>;
  onLogOut?: () => Promise<void>;
  railTooltip?: string;
  hasRunningWork: boolean;
};

type UserAuthIdentity = {
  showSignIn: boolean;
  label: string;
  image: string | null;
};

function firstPresentText(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function userAuthIdentity(account: AccountState | null): UserAuthIdentity {
  const activeAccount = account?.accounts.find((candidate) => candidate.isActive) ?? null;
  const profile = account?.profile ?? null;
  const activeHandle = account?.activeProfile?.handle ?? null;
  const signedIn = account?.state === "signed_in";
  const pending = account?.state === "loading" || account?.state === "switching";
  const label = signedIn
    ? firstPresentText(
        account?.label,
        profile?.handle,
        profile?.name,
        profile?.email,
        activeAccount?.displayLabel,
        activeAccount?.handle,
        activeHandle,
        account?.email,
        "Signed in",
      )
    : pending
      ? "Loading account"
      : "Sign in";

  return {
    showSignIn: !signedIn && !pending,
    label: label ?? "Account",
    image: account?.avatarUrl ?? profile?.image ?? activeAccount?.avatarUrl ?? null,
  };
}

export function AccountMenu({
  account,
  open,
  organizations,
  selectedTeamId,
  onOpenActivity,
  onOpenChange,
  onOpenSettings,
  onOpenWalkthroughs,
  walkthroughsActive,
  onSelectTeam,
  onLogOut,
  railTooltip,
  hasRunningWork,
}: AccountMenuProps) {
  const [switchingTeamId, setSwitchingTeamId] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const identity = useMemo(() => userAuthIdentity(account), [account]);
  const { showSignIn } = identity;
  const initial = identity.label.trim().slice(0, 1).toUpperCase();
  const personalTeamId = personalModelWorkspaceId(organizations);
  const teams = organizations.filter(team => team.teamId !== personalTeamId && team.status === "active");
  useEffect(() => {
    if (!open) return;
    if (showSignIn) {
      onOpenChange(false);
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) onOpenChange(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onOpenChange(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onOpenChange, open, showSignIn]);

  return (
    <div className="user-auth-footer" ref={menuRef}>
      <button
        type="button"
        className={`user-auth-trigger ${open && !showSignIn ? "active" : ""}`}
        aria-haspopup={showSignIn ? undefined : "menu"}
        aria-expanded={showSignIn ? undefined : open}
        aria-label={showSignIn ? identity.label : `${identity.label} account menu`}
        data-rail-tooltip={railTooltip}
        onClick={showSignIn ? onOpenSettings : () => onOpenChange(!open)}
      >
        <span className="user-auth-avatar" aria-hidden="true">
          {showSignIn ? <UserRound size={16} /> : identity.image ? <img src={identity.image} alt="" /> : initial ? <span>{initial}</span> : <UserRound size={16} />}
        </span>
        <span className="user-auth-name">{identity.label}</span>
        {!showSignIn && <ChevronDown className="user-auth-trigger-chevron" size={13} aria-hidden />}
      </button>

      {open && !showSignIn ? (
        <div className="user-auth-menu" role="menu" aria-label="Account">
          <div className="user-auth-menu-header">
            <span className="user-auth-menu-avatar" aria-hidden="true">
              {identity.image ? (
                <img src={identity.image} alt="" />
              ) : initial ? (
                <span>{initial}</span>
              ) : (
                <UserRound size={17} />
              )}
            </span>
            <span className="user-auth-menu-identity">
              <strong>{identity.label}</strong>
              {account?.state === "signed_in" && account.environment ? (
                <small title={account.baseUrl ?? undefined}>
                  {account.environment.slice(0, 1).toUpperCase() + account.environment.slice(1)}
                </small>
              ) : null}
            </span>
          </div>
          {onSelectTeam && (teams.length > 0 || selectedTeamId && selectedTeamId !== personalTeamId) ? (
            <DropdownSelect
              className="user-auth-team-picker"
              label="Workspace"
              icon={<Shapes size={15} aria-hidden="true" />}
              placement="right"
              floating
              openOnHover
              floatingMenuWidth={260}
              disabled={switchingTeamId !== null}
              value={selectedTeamId === personalTeamId ? "" : selectedTeamId ?? ""}
              options={[
                { value: "", label: "Personal" },
                ...(selectedTeamId && selectedTeamId !== personalTeamId && !teams.some(team => team.teamId === selectedTeamId)
                  ? [{ value: selectedTeamId, label: "Selected workspace unavailable", disabled: true }] : []),
                ...teams.map(team => ({ value: team.teamId, label: team.displayName })),
              ]}
              onChange={async (teamId) => {
                if (teamId === (selectedTeamId === personalTeamId ? "" : selectedTeamId ?? "")) return;
                setSwitchingTeamId(teamId);
                try {
                  await onSelectTeam(teamId || null);
                } catch {
                  // The app-level handler reports the failure without closing the account menu.
                } finally {
                  setSwitchingTeamId(null);
                }
              }}
            />
          ) : null}
          <div className="user-auth-menu-divider" />
          {onOpenActivity ? (
            <button
              type="button"
              className="user-auth-menu-link"
              role="menuitem"
              onClick={() => {
                onOpenChange(false);
                onOpenActivity();
              }}
            >
              <ChartColumnStacked size={15} />
              <span>Activity</span>
            </button>
          ) : null}
          <AppearanceMenuItem />
          <button
            type="button"
            className="user-auth-menu-link"
            role="menuitem"
            onClick={() => {
              onOpenChange(false);
              onOpenSettings();
            }}
          >
            <Settings size={15} />
            <span>Settings</span>
          </button>
          <DesktopUpdateMenu hasRunningWork={hasRunningWork} />
          <AccountHelpSubmenu onOpenWalkthroughs={onOpenWalkthroughs} walkthroughsActive={walkthroughsActive}
            onCloseAccount={() => onOpenChange(false)} />
          {account?.state === "signed_in" && onLogOut ? (
            <button
              type="button"
              className="user-auth-menu-link"
              role="menuitem"
              disabled={loggingOut}
              onClick={async () => {
                setLoggingOut(true);
                try {
                  await onLogOut();
                  onOpenChange(false);
                } catch {
                  // The app-level handler reports the failure and keeps the menu open.
                } finally {
                  setLoggingOut(false);
                }
              }}
            >
              <Power size={15} />
              <span>{loggingOut ? "Logging out…" : "Log out"}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
