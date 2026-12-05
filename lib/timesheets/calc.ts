import { DAY_NAMES, isWorkday, perthTime, publicHoliday, weekDays } from "./time";
import { LEAVE_LABEL, type Entry, type Gps, type Leave } from "./types";

export function breakMinutes(e: Entry): number {
  let ms = 0;
  for (const b of e.breaks) {
    if (typeof b.minutes === "number") ms += b.minutes * 60000;
    else if (b.start && b.end) ms += Math.max(0, Date.parse(b.end) - Date.parse(b.start));
  }
  return Math.round(ms / 60000);
}

/** Worked hours, 2 dp. Open shifts count 0 until checked out. */
export function workedHours(e: Entry | null | undefined): number {
  if (!e?.startAt || !e.endAt) return 0;
  const ms = Date.parse(e.endAt) - Date.parse(e.startAt) - breakMinutes(e) * 60000;
  return Math.max(0, Math.round((ms / 3600000) * 100) / 100);
}

/** Leave hours on one day: full working days count dayHours, weekends and public holidays 0. */
export function leaveHoursOn(l: Leave, day: string, dayHours: number): number {
  if (day < l.startDay || day > l.endDay || !isWorkday(day)) return 0;
  return l.partDay && l.hours ? l.hours : dayHours;
}

export function leaveTotalHours(l: Leave, dayHours: number): number {
  let total = 0;
  for (let d = l.startDay; d <= l.endDay; ) {
    total += leaveHoursOn(l, d, dayHours);
    const n = new Date(`${d}T00:00:00Z`);
    n.setUTCDate(n.getUTCDate() + 1);
    d = n.toISOString().slice(0, 10);
  }
  return Math.round(total * 100) / 100;
}

export const mapLink = (g: Gps | null) => (g ? `https://maps.google.com/?q=${g.lat},${g.lng}` : "");

export type DayCell = {
  day: string;
  dayName: string;
  holiday?: string;
  start: string;
  end: string;
  breakMin: number;
  hours: number;
  open: boolean;
  flags: string[];
  startMap: string;
  endMap: string;
  startAcc?: number;
  endAcc?: number;
  note: string;
  leave: { id: number; type: string; label: string; hours: number; status: string }[];
};

export type WeekRow = { staffId: string; name: string; days: DayCell[]; worked: number; leave: Record<string, number>; leaveTotal: number; total: number; flagged: number };

export function entryFlags(e: Entry): string[] {
  const f: string[] = [];
  if (e.startLate) f.push("late in");
  if (e.endLate) f.push("late out");
  if (e.edited) f.push("edited");
  if (e.startSource === "offline" || e.endSource === "offline") f.push("offline");
  if (e.startAt && !e.startGps && (e.startSource === "app" || e.startSource === "offline")) f.push("no GPS in");
  if (e.endAt && !e.endGps && (e.endSource === "app" || e.endSource === "offline")) f.push("no GPS out");
  if (e.startAt && !e.endAt) f.push("not checked out");
  return f;
}

export function weekGrid(
  monday: string,
  staff: { id: string; name: string }[],
  entries: Entry[],
  leave: Leave[],
  dayHours: number,
  today?: string,
): WeekRow[] {
  const days = weekDays(monday);
  return staff.map((s) => {
    const cells: DayCell[] = days.map((day, i) => {
      const e = entries.find((x) => x.staffId === s.id && x.day === day) || null;
      const lv = leave
        .filter((l) => l.staffId === s.id && (l.status === "approved" || l.status === "pending") && l.startDay <= day && l.endDay >= day)
        .map((l) => ({ id: l.id, type: l.type, label: LEAVE_LABEL[l.type], hours: leaveHoursOn(l, day, dayHours), status: l.status }))
        .filter((l) => l.hours > 0);
      const flags = e ? entryFlags(e) : [];
      if (e?.startAt && !e.endAt && today && day === today) flags.splice(flags.indexOf("not checked out"), 1);
      return {
        day,
        dayName: DAY_NAMES[i],
        holiday: publicHoliday(day),
        start: e?.startAt ? perthTime(e.startAt) : "",
        end: e?.endAt ? perthTime(e.endAt) : "",
        breakMin: e ? breakMinutes(e) : 0,
        hours: workedHours(e),
        open: !!(e?.startAt && !e.endAt),
        flags,
        startMap: mapLink(e?.startGps || null),
        endMap: mapLink(e?.endGps || null),
        startAcc: e?.startGps?.acc,
        endAcc: e?.endGps?.acc,
        note: e?.note || "",
        leave: lv,
      };
    });
    const worked = Math.round(cells.reduce((a, c) => a + c.hours, 0) * 100) / 100;
    const leaveBy: Record<string, number> = {};
    for (const c of cells) for (const l of c.leave) if (l.status === "approved") leaveBy[l.label] = Math.round(((leaveBy[l.label] || 0) + l.hours) * 100) / 100;
    const leaveTotal = Math.round(Object.values(leaveBy).reduce((a, b) => a + b, 0) * 100) / 100;
    return {
      staffId: s.id,
      name: s.name,
      days: cells,
      worked,
      leave: leaveBy,
      leaveTotal,
      total: Math.round((worked + leaveTotal) * 100) / 100,
      flagged: cells.filter((c) => c.flags.length).length,
    };
  });
}

const csvCell = (v: string | number) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Weekly CSV for payroll: one row per person per day, then a total row per person. */
export function weekCsv(monday: string, rows: WeekRow[]): string {
  const head = ["Week starting", "Staff", "Date", "Day", "Start", "Finish", "Break (min)", "Worked hours", "Leave type", "Leave hours", "Leave status", "Flags", "Check-in map", "Check-out map", "Note"];
  const out = [head.join(",")];
  for (const r of rows) {
    for (const c of r.days) {
      if (!c.start && !c.end && !c.leave.length) continue;
      const lv = c.leave[0];
      out.push(
        [monday, r.name, c.day, c.dayName, c.start, c.end, c.start ? c.breakMin : "", c.start ? c.hours.toFixed(2) : "", lv ? lv.label : "", lv ? lv.hours.toFixed(2) : "", lv ? lv.status : "", c.flags.join("; "), c.startMap, c.endMap, c.note]
          .map(csvCell)
          .join(","),
      );
      for (const extra of c.leave.slice(1)) out.push([monday, r.name, c.day, c.dayName, "", "", "", "", extra.label, extra.hours.toFixed(2), extra.status, "", "", "", ""].map(csvCell).join(","));
    }
    const leaveText = Object.entries(r.leave).map(([k, v]) => `${k} ${v.toFixed(2)}`).join("; ");
    out.push([monday, r.name, "TOTAL", "", "", "", "", r.worked.toFixed(2), leaveText, r.leaveTotal.toFixed(2), "", r.flagged ? `${r.flagged} flagged day(s)` : "", "", "", `Total paid hours ${r.total.toFixed(2)}`].map(csvCell).join(","));
  }
  return out.join("\r\n") + "\r\n";
}
