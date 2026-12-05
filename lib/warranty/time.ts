import { addDays, isWorkday, perthDay } from "@/lib/timesheets/time";

/** WA business days (no weekends or WA public holidays) from the day after `iso` up to today, Perth time. */
export function businessDaysSince(iso: string, now: Date = new Date()): number {
  if (!iso || Number.isNaN(Date.parse(iso))) return 0;
  const today = perthDay(now);
  let day = perthDay(iso);
  let n = 0;
  for (let i = 0; i < 400 && day < today; i++) {
    day = addDays(day, 1);
    if (isWorkday(day)) n++;
  }
  return n;
}
