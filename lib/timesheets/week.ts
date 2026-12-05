import { timesheetStaff } from "@/lib/accounts";
import { weekGrid, type WeekRow } from "./calc";
import type { Entry } from "./types";
import { dayHours } from "./flow";
import { ts } from "./store";
import { addDays, perthDay, weekStart } from "./time";

export function mondayFor(raw?: string | null): string {
  const day = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : perthDay();
  return weekStart(day);
}

export async function loadWeek(monday: string): Promise<{ monday: string; sunday: string; rows: WeekRow[]; entries: Entry[] }> {
  const sunday = addDays(monday, 6);
  const staff = timesheetStaff().map((a) => ({ id: a.id, name: a.name }));
  const entries = await ts("entriesBetween", monday, sunday);
  const leave = await ts("listLeave", { from: monday, to: sunday, status: ["approved", "pending"] });
  // Anyone with entries who is no longer on the list still shows (so nothing goes missing from payroll).
  for (const e of entries) if (!staff.some((s) => s.id === e.staffId)) staff.push({ id: e.staffId, name: `${e.staffId} (not on list)` });
  return { monday, sunday, entries, rows: weekGrid(monday, staff, entries, leave, dayHours(), perthDay()) };
}
