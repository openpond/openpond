import { ProjectMembershipOriginSchema, type ProjectMembershipOrigin } from "@openpond/contracts";

type Destination = { origin: ProjectMembershipOrigin; name: string };

export function readDraftDestination(key: string): Destination | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!value || typeof value !== "object" || !("origin" in value) || !("name" in value) || typeof value.name !== "string") return null;
    const parsed = ProjectMembershipOriginSchema.safeParse(value.origin);
    return parsed.success && parsed.data.projectKey.startsWith("training:") ? { origin: parsed.data, name: value.name } : null;
  } catch { return null; }
}

export function rememberDraftDestination(key: string, destination: Destination) {
  try { localStorage.setItem(key, JSON.stringify(destination)); } catch { /* The renderer can still keep its active selection. */ }
}
