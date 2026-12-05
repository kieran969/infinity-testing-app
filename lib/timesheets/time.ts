/** Perth time helpers. WA has no daylight saving: always UTC+8. */
export const PERTH_OFFSET_MS = 8 * 60 * 60 * 1000;

const p2 = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD in Perth for an instant. */
export function perthDay(at: Date | number | string = new Date()): string {
  const t = new Date(at).getTime() + PERTH_OFFSET_MS;
  return new Date(t).toISOString().slice(0, 10);
}

/** HH:MM in Perth for an instant. */
export function perthTime(at: Date | number | string): string {
  const d = new Date(new Date(at).getTime() + PERTH_OFFSET_MS);
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
}

/** ISO instant for a Perth day + HH:MM. */
export function perthInstant(day: string, hm: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{1,2}:\d{2}$/.test(hm)) throw new Error("Bad date or time.");
  const [h, m] = hm.split(":").map(Number);
  if (h > 23 || m > 59) throw new Error("Bad time.");
  return new Date(Date.parse(`${day}T${p2(h)}:${p2(m)}:00+08:00`)).toISOString();
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function isWeekend(day: string): boolean {
  return weekdayIndex(day) >= 5;
}

/** Monday of the week containing day. */
export function weekStart(day: string): string {
  return addDays(day, -weekdayIndex(day));
}

export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * WA public holidays (state-wide), from wa.gov.au "Public holidays in Western Australia" (2026–2027 table,
 * updated 5 Nov 2026). Weekend holidays are listed for completeness; reminders only run Mon–Fri anyway.
 * Regional King's Birthday dates are not included. Add 2028 when gazetted (the schedule changes in 2028).
 */
export const WA_PUBLIC_HOLIDAYS: Record<string, string> = {
  "2026-01-01": "New Year's Day",
  "2026-01-26": "Australia Day",
  "2026-03-02": "Labour Day",
  "2026-04-03": "Good Friday",
  "2026-04-05": "Easter Sunday",
  "2026-04-06": "Easter Monday",
  "2026-04-25": "Anzac Day",
  "2026-04-27": "Anzac Day (additional)",
  "2026-06-01": "Western Australia Day",
  "2026-09-28": "King's Birthday",
  "2026-12-25": "Christmas Day",
  "2026-12-26": "Boxing Day",
  "2026-12-28": "Boxing Day (additional)",
  "2027-01-01": "New Year's Day",
  "2027-01-26": "Australia Day",
  "2027-03-01": "Labour Day",
  "2027-03-26": "Good Friday",
  "2027-03-28": "Easter Sunday",
  "2027-03-29": "Easter Monday",
  "2027-04-25": "Anzac Day",
  "2027-04-26": "Anzac Day (additional)",
  "2027-06-07": "Western Australia Day",
  "2027-09-27": "King's Birthday",
  "2027-12-25": "Christmas Day",
  "2027-12-26": "Boxing Day",
  "2027-12-27": "Christmas Day (additional)",
  "2027-12-28": "Boxing Day (additional)",
};

export function publicHoliday(day: string): string | undefined {
  return WA_PUBLIC_HOLIDAYS[day];
}

/** Working day for leave hours and reminders: Mon–Fri and not a WA public holiday. */
export function isWorkday(day: string): boolean {
  return !isWeekend(day) && !publicHoliday(day);
}
