import type { SidebarAppPreference, SidebarAppPreferences } from "@openpond/contracts";

export const RECENT_LOCAL_SIDEBAR_APP_PREFERENCE_TTL_MS = 60_000;
export const RECENT_LOCAL_LAYOUT_WIDTH_PREFERENCE_TTL_MS = 60_000;

export type SidebarAppPreferenceChangeTimes = Record<string, number>;
export type LayoutWidthPreferenceChange = {
  value: number;
  changedAt: number;
};

export function recordSidebarAppPreferenceChanges(
  changeTimes: SidebarAppPreferenceChangeTimes,
  previous: SidebarAppPreferences,
  next: SidebarAppPreferences,
  changedAt = Date.now(),
): void {
  for (const appId of preferenceIds(previous, next)) {
    if (!sameSidebarAppPreference(previous[appId], next[appId])) {
      changeTimes[appId] = changedAt;
    }
  }
}

export function mergeSidebarAppPreferencesPreservingRecentLocal(
  current: SidebarAppPreferences,
  incoming: SidebarAppPreferences,
  changeTimes: SidebarAppPreferenceChangeTimes,
  now = Date.now(),
): SidebarAppPreferences {
  const merged: SidebarAppPreferences = { ...incoming };
  for (const [appId, changedAt] of Object.entries(changeTimes)) {
    if (now - changedAt > RECENT_LOCAL_SIDEBAR_APP_PREFERENCE_TTL_MS) {
      delete changeTimes[appId];
      continue;
    }
    const currentHasPreference = hasOwn(current, appId);
    const currentPreference = current[appId];
    if (!currentHasPreference || sameSidebarAppPreference(currentPreference, incoming[appId])) continue;
    merged[appId] = currentPreference;
  }
  return merged;
}

export function recordLayoutWidthPreferenceChange(
  previous: number,
  next: number,
  changedAt = Date.now(),
): LayoutWidthPreferenceChange | null {
  return previous === next ? null : { value: next, changedAt };
}

export function mergeLayoutWidthPreferencePreservingRecentLocal(
  incoming: number,
  localChange: LayoutWidthPreferenceChange | null,
  now = Date.now(),
): { value: number; localChange: LayoutWidthPreferenceChange | null } {
  if (!localChange) return { value: incoming, localChange: null };
  if (now - localChange.changedAt > RECENT_LOCAL_LAYOUT_WIDTH_PREFERENCE_TTL_MS) {
    return { value: incoming, localChange: null };
  }
  if (incoming === localChange.value) return { value: incoming, localChange };
  return { value: localChange.value, localChange };
}

function preferenceIds(previous: SidebarAppPreferences, next: SidebarAppPreferences): Set<string> {
  return new Set([...Object.keys(previous), ...Object.keys(next)]);
}

function sameSidebarAppPreference(
  left: SidebarAppPreference | undefined,
  right: SidebarAppPreference | undefined,
): boolean {
  return (
    left?.pinned === right?.pinned &&
    left?.archived === right?.archived &&
    left?.order === right?.order
  );
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
