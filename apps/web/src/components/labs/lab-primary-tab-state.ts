import { useSyncExternalStore } from "react";
import type { SettingsSection } from "../../lib/app-models";
import { modelsPath, modelsRouteFromLocation, type ModelsRoute } from "./models-route";
import { diagnosticLocationHash } from "./diagnostic-location";
export * from "./models-route";

export type ProjectsDesktopRoute = { kind: "view"; view: "projects"; projectId?: string };
export type DesktopRoute =
  | { kind: "models"; route: ModelsRoute }
  | { kind: "models_unavailable"; pathname: string; search: string }
  | { kind: "settings"; section: SettingsSection; returnTo?: string }
  | { kind: "chat"; sessionId: string | null }
  | ProjectsDesktopRoute
  | { kind: "view"; view: "team"; section?: "overview" | "tasks" }
  | { kind: "view"; view: "apps" | "outputs" | "scheduled" | "community" };
type NavigationMode = "push" | "replace";
type NavigationGuard = (destination: string, changingProject?: boolean) => boolean | Promise<boolean>;
const guards = new Set<NavigationGuard>();
const listeners = new Set<() => void>();
const settingsSections = new Set<SettingsSection>(["appearance", "account", "notifications", "voice", "harness", "harness-refiner", "harness-continuous-review", "harness-contents", "harness-releases", "profile", "skills", "configuration", "context", "training", "subagents", "editor", "providers", "extensions", "conversation-imports", "dataset-storage", "remote", "usage", "personalization", "diagnostics"]);
const viewPaths = { apps: "/apps", outputs: "/outputs", projects: "/projects", scheduled: "/workflows", team: "/team", community: "/community" } as const;
let listening = false;
let cacheKey = "";
let cachedDesktop: DesktopRoute | null = null;
let cachedModels: ModelsRoute | null = null;
let acceptedPath = "";
let acceptedIndex = 0;
let restoring: (() => void) | null = null;
let popDecisionPending = false;
let allowedPopIndex: number | null = null;
let deciding = false;

export function desktopRouteFromLocation(input: { pathname: string; search?: string }): DesktopRoute | null {
  if (input.pathname === "/get-started" || input.pathname === "/get-started/") return { kind: "chat", sessionId: null };
  const route = modelsRouteFromLocation(input);
  if (route) return { kind: "models", route: route.page === "home" ? { ...route, page: "models" } : route };
  const parts = input.pathname.split("/").filter(Boolean);
  if (parts[0] === "models" || parts[0] === "console") return { kind: "models_unavailable", pathname: input.pathname, search: input.search ?? "" };
  if (parts[0] === "settings" && parts.length === 2 && settingsSections.has(parts[1] as SettingsSection)) {
    const returnTo = safeModelsReturn(new URLSearchParams(input.search ?? "").get("returnTo"));
    return { kind: "settings", section: parts[1] as SettingsSection, ...(returnTo ? { returnTo } : {}) };
  }
  if (parts[0] === "chat" && parts.length <= 2) {
    try { return { kind: "chat", sessionId: parts[1] && parts[1] !== "new" ? decodeURIComponent(parts[1]) : null }; } catch { return null; }
  }
  if (parts[0] === "projects" && parts.length <= 2) {
    try { return parts[1] ? { kind: "view", view: "projects", projectId: decodeURIComponent(parts[1]) } : { kind: "view", view: "projects" }; }
    catch { return null; }
  }
  if (input.pathname === "/team/overview") return { kind: "view", view: "team", section: "overview" };
  if (input.pathname === "/team/tasks") return { kind: "view", view: "team", section: "tasks" };
  const view = (Object.keys(viewPaths) as Array<keyof typeof viewPaths>).find((key) => viewPaths[key] === input.pathname);
  return view ? { kind: "view", view } : null;
}

export function desktopPath(route: DesktopRoute): string {
  if (route.kind === "models") return modelsPath(route.route);
  if (route.kind === "models_unavailable") return `${route.pathname}${route.search}`;
  if (route.kind === "settings") {
    const returnTo = safeModelsReturn(route.returnTo ?? null);
    return `/settings/${route.section}${returnTo ? `?${new URLSearchParams({ returnTo })}` : ""}`;
  }
  if (route.kind === "chat") return route.sessionId ? `/chat/${encodeURIComponent(route.sessionId)}` : "/chat/new";
  if (route.view === "projects" && route.projectId) return `/projects/${encodeURIComponent(route.projectId)}`;
  if (route.view === "team" && route.section) return `/team/${route.section}`;
  return viewPaths[route.view];
}

export function settingsReturnRoute(route: DesktopRoute | null): DesktopRoute {
  const returnTo = route?.kind === "settings" ? safeModelsReturn(route.returnTo ?? null) : null;
  if (returnTo) {
    const url = new URL(returnTo, "https://local.openpond.invalid");
    const parsed = modelsRouteFromLocation(url);
    if (parsed) return { kind: "models", route: parsed };
  }
  return { kind: "chat", sessionId: null };
}

function safeModelsReturn(value: string | null): string | null {
  if (!value || value.length > 6_000 || !["/models", "/console"].some(prefix => value.startsWith(prefix)) || value.startsWith("//")) return null;
  const url = new URL(value, "https://local.openpond.invalid");
  if (url.origin !== "https://local.openpond.invalid" || url.hash) return null;
  const route = modelsRouteFromLocation(url);
  return route ? modelsPath(route) : null;
}

function locationPath(): string { return `${window.location.pathname}${window.location.search}${diagnosticLocationHash(window.location)}`; }
function readLocation() {
  if (typeof window === "undefined") return;
  // Browser Back changes window.location before a draft-exit decision resolves.
  // Render the last accepted location until the guard accepts the transition.
  const key = listening ? acceptedPath : locationPath();
  if (key === cacheKey) return;
  cacheKey = key;
  cachedDesktop = desktopRouteFromLocation(new URL(key, window.location.origin));
  cachedModels = cachedDesktop?.kind === "models" ? cachedDesktop.route : null;
}
function notify() {
  cacheKey = "";
  readLocation();
  for (const listener of listeners) listener();
}
async function permit(path: string, changingProject = false): Promise<boolean> {
  if (deciding) return false;
  deciding = true;
  // A later editor may be inside an earlier one. Ask it first so a clean
  // parent's onLeave cannot unmount a child with unsaved changes.
  try { for (const guard of [...guards].reverse()) if (!await guard(path, changingProject)) return false; return true; }
  finally { deciding = false; }
}
function historyState(index: number) { return { ...window.history.state, openpondNavigationIndex: index }; }
async function onPopState() {
  const targetPath = locationPath();
  const targetIndex = typeof window.history.state?.openpondNavigationIndex === "number" ? window.history.state.openpondNavigationIndex : acceptedIndex - 1;
  if (restoring && targetIndex === acceptedIndex) {
    const resolve = restoring;
    restoring = null;
    resolve();
    return;
  }
  if (allowedPopIndex === targetIndex || guards.size === 0) {
    allowedPopIndex = null;
    acceptedPath = targetPath;
    acceptedIndex = targetIndex;
    window.history.replaceState(historyState(acceptedIndex), "", targetPath);
    notify();
    return;
  }
  if (targetIndex === acceptedIndex) return;
  if (popDecisionPending || deciding) {
    restoring ??= () => undefined;
    window.history.go(acceptedIndex - targetIndex);
    return;
  }
  popDecisionPending = true;
  const delta = targetIndex - acceptedIndex;
  try {
    // Restore the editor's history entry before asking. Additional Back/Forward
    // presses restore that same entry without replacing the pending destination.
    await new Promise<void>((resolve) => {
      restoring = resolve;
      window.history.go(-delta);
    });
    if (await permit(targetPath)) {
      allowedPopIndex = targetIndex;
      window.history.go(delta);
    }
  } finally { popDecisionPending = false; }
}
function startListening() {
  if (listening || typeof window === "undefined") return;
  const initialRoute = desktopRouteFromLocation(window.location);
  acceptedPath = initialRoute ? `${desktopPath(initialRoute)}${diagnosticLocationHash(window.location)}` : locationPath();
  acceptedIndex = typeof window.history.state?.openpondNavigationIndex === "number" ? window.history.state.openpondNavigationIndex : 0;
  window.history.replaceState(historyState(acceptedIndex), "", acceptedPath);
  window.addEventListener("popstate", onPopState);
  listening = true;
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  startListening();
  return () => { listeners.delete(listener); };
}
export function registerDesktopNavigationGuard(guard: NavigationGuard): () => void {
  guards.add(guard);
  startListening();
  return () => { guards.delete(guard); };
}
/** Local detail panes must honor the same draft guards as URL navigation. */
export async function requestDesktopViewChange(action: () => void, changingProject = false): Promise<void> {
  if (!popDecisionPending && await permit(locationPath(), changingProject)) action();
}
export function useModelsRoute(): ModelsRoute | null {
  return useSyncExternalStore(subscribe, () => { readLocation(); return cachedModels; }, () => null);
}
export function useDesktopRoute(): DesktopRoute | null {
  return useSyncExternalStore(subscribe, () => { readLocation(); return cachedDesktop; }, () => null);
}
/** The Projects dialog sits over the workspace, so its internal navigation is not a workspace exit. */
export function replaceDesktopProjectsRoute(current: ProjectsDesktopRoute, destination: DesktopRoute | null): boolean {
  startListening();
  if (popDecisionPending || deciding || cachedDesktop !== current || locationPath() !== acceptedPath) return false;
  const path = destination ? desktopPath(destination) : "/";
  if (path !== acceptedPath) {
    acceptedPath = path;
    window.history.replaceState(historyState(acceptedIndex), "", path);
    notify();
  }
  return true;
}

export async function navigateDesktopRoute(route: DesktopRoute, mode: NavigationMode = "push", isCurrent: () => boolean = () => true, changingProject = false): Promise<boolean> {
  if (typeof window === "undefined" || !isCurrent()) return false;
  startListening();
  if (popDecisionPending) return false;
  if (route.kind === "settings" && !route.returnTo) {
    const current = desktopRouteFromLocation(window.location);
    const returnTo = current?.kind === "models" ? modelsPath(current.route) : current?.kind === "settings" ? current.returnTo : undefined;
    if (returnTo) route = { ...route, returnTo };
  }
  const path = desktopPath(route);
  // A scope switch can unmount editors even if the URL is unchanged.
  if (locationPath() === path && !changingProject) return true;
  const origin = acceptedPath;
  const index = acceptedIndex;
  if (!await permit(path, changingProject) || !isCurrent()) return false;
  // The layout or history may have changed while a draft dialog was open.
  if (popDecisionPending || acceptedPath !== origin || acceptedIndex !== index || locationPath() !== origin) return false;
  if (locationPath() === path) return true;
  if (mode === "push") acceptedIndex++;
  window.history[mode === "replace" ? "replaceState" : "pushState"](historyState(acceptedIndex), "", path);
  acceptedPath = path;
  notify();
  return true;
}
// A deliberate arrangement can hide the tool currently represented in the
// address. Clear that address while keeping the mounted conversation and tool owners.
export function clearDesktopRouteForLayout(): void {
  startListening();
  if (popDecisionPending) return;
  acceptedPath = "/";
  window.history.replaceState(historyState(acceptedIndex), "", acceptedPath);
  notify();
}

export function navigateModelsRoute(route: ModelsRoute, mode: NavigationMode = "push"): Promise<boolean> {
  return navigateDesktopRoute({ kind: "models", route }, mode);
}
