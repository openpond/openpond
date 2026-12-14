import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile, readOptionalFile } from "@openpond/persistence";

type Summary = { status: "idle" | "active"; latestMessageAt: string | null };

// One bounded snapshot per app home. Never persist prompts, goal text, working
// directories or native parentage here. The source header still owns identity.
export async function openHistorySummaryCache(home: string) {
  const file = path.join(home, "cache", "codex-history-v1.json");
  const previous = new Map<string, Summary>();
  try {
    if ((await lstat(file)).size <= 128 * 1024) {
      const entries = JSON.parse(await readOptionalFile(file) ?? "[]");
      if (Array.isArray(entries)) for (const entry of entries) {
        if (!Array.isArray(entry)) continue;
        const [key, status, latestMessageAt] = entry;
        if (typeof key === "string" && /^[a-f0-9]{64}$/.test(key) &&
            (status === "active" || status === "idle") &&
            (latestMessageAt === null || (typeof latestMessageAt === "string" &&
              Number.isFinite(Date.parse(latestMessageAt))))) {
          previous.set(key, { status, latestMessageAt });
        }
      }
    }
  } catch { /* Missing or damaged cache. Recompute from the original logs. */ }

  const next = new Map<string, Summary>();
  return {
    key(filePath: string, revision: string) {
      return createHash("sha256").update(filePath).update("\0").update(revision).digest("hex");
    },
    read(key: string) {
      const row = previous.get(key);
      if (row) next.set(key, row);
      return row;
    },
    remember(key: string, summary: Summary) {
      next.set(key, summary);
    },
    async save() {
      if (next.size === previous.size && [...next.keys()].every(key => previous.has(key))) return;
      const rows = [...next].slice(0, 500).map(([key, value]) => [key, value.status, value.latestMessageAt]);
      // This cache is expendable. A write failure cannot hide valid sessions.
      await atomicWriteFile(file, JSON.stringify(rows)).catch(() => {});
    },
  };
}
