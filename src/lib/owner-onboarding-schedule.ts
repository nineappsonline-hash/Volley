import type { VenueUnavailableSlot } from "./types";

export type OwnerScheduleWindow = VenueUnavailableSlot & { court_number: number };
type AddResult = { windows: OwnerScheduleWindow[] } | { error: "days" | "hours" | "courts" | "overlap" | "limit" };
const clock = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function addOwnerScheduleWindows(existing: OwnerScheduleWindow[], days: number[], start: string, end: string, courtCount: number, court: number | "all"): AddResult {
  if (!days.length || days.some(n => !Number.isInteger(n) || n < 0 || n > 6)) return { error: "days" };
  if (!clock(start) || !clock(end) || start >= end) return { error: "hours" };
  if (!Number.isInteger(courtCount) || courtCount < 1 || courtCount > 100 || (court !== "all" && (!Number.isInteger(court) || court < 1 || court > courtCount))) return { error: "courts" };
  const targets = court === "all" ? Array.from({length: courtCount}, (_, i) => i + 1) : [court];
  const additions = targets.flatMap(court_number => [...new Set(days)].map(weekday => ({court_number, weekday, start, end})));
  const windows = [...existing];
  for (const next of additions) {
    const conflicts = windows.filter(v => v.weekday === next.weekday && v.court_number === next.court_number);
    if (conflicts.some(v => v.start === next.start && v.end === next.end)) continue;
    if (conflicts.some(v => v.start < next.end && next.start < v.end)) return { error: "overlap" };
    windows.push(next);
  }
  if (windows.length > 700) return { error: "limit" };
  return { windows: windows.sort((a,b) => a.court_number-b.court_number || a.weekday-b.weekday || a.start.localeCompare(b.start)) };
}
