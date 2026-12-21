import type { HostedSavedWorkSchedule, LocalAgentSchedule } from "@openpond/contracts";

export function zoneLabel(timeZone: string, occurrence?: string | null) {
  const date = occurrence ? new Date(occurrence) : new Date();
  try {
    const part = (timeZoneName: "short" | "shortOffset") =>
      new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName }).formatToParts(date)
        .find((p) => p.type === "timeZoneName")?.value;
    const city = timeZone.split("/").at(-1)!.replaceAll("_", " ");
    const short = part("short");
    const offset = part("shortOffset");
    return timeZone === "UTC" ? "UTC" : [city, short, offset !== short ? offset : null].filter(Boolean).join(" ");
  } catch { return timeZone; }
}

export function formatScheduledRunAt(
  value: string | null | undefined,
  timeZone: string | null,
  precision: "minute" | "second" = "minute",
): string {
  if (!value) return "None";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "None";
  try {
    const scheduled = date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: precision === "second" ? "2-digit" : undefined,
      timeZone: timeZone ?? undefined, timeZoneName: "short",
    });
    if (!timeZone || timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone) return scheduled;
    const here = date.toLocaleString(undefined, {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });
    return here + " here / " + scheduled + " scheduled";
  } catch {
    return date.toLocaleString();
  }
}

export function runStatusLabel(value: string): string {
  return capitalize(value.replaceAll("_", " "));
}

export function capitalize(value: string): string {
  return value.replace(/^./, (character) => character.toUpperCase());
}

export function formatLocalTime(value: string): string {
  const [hours = "0", minutes = "00"] = value.split(":");
  const date = new Date(2020, 0, 1, Number(hours), Number(minutes));
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function recurrenceForEditor(
  schedule: HostedSavedWorkSchedule
): NonNullable<HostedSavedWorkSchedule["recurrence"]> {
  return (
    schedule.recurrence ?? {
      version: 1,
      kind: "daily",
      timeZone: schedule.timeZone || localTimeZone(),
      startDate: new Intl.DateTimeFormat("sv-SE", { timeZone: schedule.timeZone || localTimeZone() }).format(new Date()),
      localTime: "08:00",
      end: { kind: "never" },
    }
  );
}

export function localScheduleInput(schedule: LocalAgentSchedule): string {
  const prompt = schedule.input.prompt;
  if (typeof prompt === "string" && prompt.trim()) return prompt.trim();
  return Object.keys(schedule.input).length > 0
    ? JSON.stringify(schedule.input, null, 2)
    : "No task input configured.";
}

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
