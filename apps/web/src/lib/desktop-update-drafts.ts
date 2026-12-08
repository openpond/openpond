import { TaskResourceContextsSchema } from "@openpond/contracts";
import type { StoredComposerDraft } from "./composer-draft-store";
import { DecisionChatDraftsSchema } from "./decision-chat-draft";
import { ResourceSetupDraftSchema } from "@openpond/contracts/resource-setup";
const KEY = "openpond.desktop-update-drafts.v1";
const MAX_SNAPSHOT_CHARACTERS = 512 * 1024;

// Renderer reloads and explicit update restarts share this recovery snapshot.
// Storage stays local to the Electron profile; no draft is sent over updater IPC.
export function saveDesktopUpdateDrafts(drafts: Record<string, StoredComposerDraft>, storage: Storage = window.localStorage): void {
  storage.setItem(KEY, serializeComposerDrafts(drafts));
}

export function serializeComposerDrafts(drafts: Record<string, StoredComposerDraft>): string {
  if (Object.keys(drafts).length > 512) throw new Error("Too many unsent drafts for local recovery.");
  const serialized = JSON.stringify(drafts);
  if (serialized.length > MAX_SNAPSHOT_CHARACTERS) throw new Error("Unsent drafts exceed local recovery capacity.");
  return serialized;
}

export function restoreDesktopUpdateDrafts(storage?: Storage): Record<string, StoredComposerDraft> {
  try {
    return parseComposerDrafts((storage ?? window.localStorage).getItem(KEY)) ?? {};
  } catch {
    return {};
  }
}

export function parseComposerDrafts(raw: string | null): Record<string, StoredComposerDraft> | null {
  try {
    if (!raw || raw.length > MAX_SNAPSHOT_CHARACTERS) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (Object.keys(parsed).length > 512) return null;
    const drafts: Record<string, StoredComposerDraft> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!/^(?:new-chat|(?:session|project|hosted-project|app|setup):.+)$/.test(key)) continue;
      if (typeof value === "string") drafts[key] = value;
      else if (value && typeof value === "object" && !Array.isArray(value)) {
        const entry = value as Record<string, unknown>;
        const contexts = TaskResourceContextsSchema.safeParse(entry.resourceContexts);
        const decisions = DecisionChatDraftsSchema.safeParse(entry.decisionInputs);
        const resourceSetup = ResourceSetupDraftSchema.safeParse(entry.resourceSetup);
        if (typeof entry.prompt === "string" && contexts.success) drafts[key] = {prompt:entry.prompt,resourceContexts:contexts.data,
          ...(decisions.success ? { decisionInputs: decisions.data } : {}),
          ...(resourceSetup.success ? { resourceSetup: resourceSetup.data } : {})};
      }
    }
    return drafts;
  } catch {
    return null;
  }
}
