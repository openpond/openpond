export function formatScheduledRunAt(
  value: string | null | undefined,
  timeZone: string | null,
  precision: "minute" | "second" = "minute",
): string {
  if (!value) return "None";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "None";
  try {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: precision === "second" ? "2-digit" : undefined,
      ...(timeZone ? { timeZone, timeZoneName: "short" as const } : {}),
    });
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
