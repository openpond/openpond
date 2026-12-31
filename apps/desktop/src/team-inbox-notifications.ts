import { Notification } from "electron";

// The renderer owns the decision and review link. Only ephemeral click IDs ever
// cross the notification bridge, even for an unsupported or muted desktop.
const notices = new Map<string, Notification>();
const delivered = new Set<string>();

export function clearTeamInboxNotifications() {
  for (const notice of notices.values()) notice.close();
  notices.clear();
  delivered.clear();
}

export function syncTeamInboxNotifications(raw: unknown, open: (id: string) => void): boolean {
  if (!Array.isArray(raw) || raw.length > 50 || raw.some(id =>
    typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))) {
    throw new Error("Invalid Inbox notifications.");
  }
  const pending = new Set<string>(raw);
  for (const id of delivered) {
    if (pending.has(id)) continue;
    delivered.delete(id);
    const notice = notices.get(id);
    notices.delete(id);
    notice?.close();
  }
  if ((process.platform !== "darwin" && process.platform !== "linux") || !Notification.isSupported()) {
    clearTeamInboxNotifications();
    return false;
  }
  for (const id of pending) {
    if (delivered.has(id)) continue;
    delivered.add(id);
    const notice = new Notification({
      title: "OpenPond Inbox",
      body: "A team request needs your attention.",
    });
    notices.set(id, notice);
    notice.once("click", () => {
      if (notices.get(id) !== notice) return;
      notices.delete(id);
      // Some Linux notification servers invoke the action without dismissing it.
      notice.close();
      open(id);
    });
    const dismiss = () => {
      if (notices.get(id) === notice) notices.delete(id);
    };
    notice.once("close", dismiss);
    notice.once("failed", dismiss);
    notice.show();
  }
  return true;
}
