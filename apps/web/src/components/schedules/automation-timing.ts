import { SavedWorkRecurrenceSchema, type SavedWorkRecurrence } from "@openpond/contracts";

export const frequencyOptions = [
  { value: "daily", label: "Every day" }, { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }, { value: "once", label: "Once" },
];

const weekday = (date: Date) => new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(date).toLowerCase();

export function automationTiming(kind: string, startDate: string, localTime: string, zone: string, previous?: SavedWorkRecurrence) {
  const start = new Date(startDate + "T12:00:00Z");
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== startDate) return null;
  const samePattern = previous?.kind === kind && previous.startDate === startDate;
  const parsed = SavedWorkRecurrenceSchema.safeParse({
    version: 1, kind, startDate, localTime, timeZone: zone, end: previous?.end ?? { kind: "never" },
    ...(kind === "weekly" ? { weekdays: samePattern ? previous.weekdays : [weekday(start)] } : {}),
    ...(kind === "monthly" ? { dayOfMonth: samePattern ? previous.dayOfMonth : start.getUTCDate() } : {}),
  });
  if (!parsed.success) return null;
  const recurrence = parsed.data;
  try {
    // Compare wall-clock dates in the selected timezone. Actual dispatch is owned by the scheduler.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: recurrence.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date());
    const now = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const today = [now.year, now.month, now.day].join("-");
    const candidate = new Date((today > startDate ? today : startDate) + "T12:00:00Z");
    for (let i = 0; i < 65; i++, candidate.setUTCDate(candidate.getUTCDate() + 1)) {
      const date = candidate.toISOString().slice(0, 10);
      if (recurrence.end.kind === "on_date" && date > recurrence.end.date) break;
      if (kind === "once" && date !== startDate) break;
      if (date === today && localTime <= now.hour + ":" + now.minute) continue;
      if (kind === "weekdays" && [0, 6].includes(candidate.getUTCDay())) continue;
      if (kind === "weekly" && !recurrence.weekdays?.some(day => day === weekday(candidate))) continue;
      if (kind === "monthly" && recurrence.dayOfMonth !== candidate.getUTCDate()) continue;
      const label = candidate.toLocaleDateString(undefined, {
        weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
      });
      return { recurrence, next: label + " at " + localTime + " (" + recurrence.timeZone + ")" };
    }
  } catch { /* An IANA zone may be incomplete while editing. */ }
  return null;
}
