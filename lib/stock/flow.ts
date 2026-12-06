import { accountById } from "@/lib/accounts";
import { adminIds, notifyAdmins, notifyStaff, type NotifyResult } from "@/lib/push/notify";
import { staffLeaveOn } from "@/lib/servicem8/client";
import { ts } from "@/lib/timesheets/store";
import { isWorkday, perthDay, publicHoliday, weekdayIndex } from "@/lib/timesheets/time";
import { st } from "./store";
import { pullUsage } from "./sm8";
import type { RestockReminder } from "./types";

/** Read-only ServiceM8 usage → pending van deductions. Never throws: a failure is reported as "skipped". */
export async function syncUsage(now = new Date()): Promise<{ added: number; matched: number; unmatched: number; noVan: number; jobs: number; skipped: string }> {
  try {
    const since = await st("getCursor", "sm8-usage");
    const pull = await pullUsage(since, now);
    const r = pull.lines.length ? await st("ingestUsage", pull.lines) : { added: 0, matched: 0, unmatched: 0, noVan: 0 };
    if (!pull.skipped || pull.cursor !== since) await st("setCursor", "sm8-usage", pull.cursor);
    return { ...r, jobs: pull.jobs, skipped: pull.skipped };
  } catch (e) {
    return { added: 0, matched: 0, unmatched: 0, noVan: 0, jobs: 0, skipped: `ServiceM8 usage skipped: ${(e as Error).message}` };
  }
}

export type StockReminderResult = { day: string; skipped: string; sent: NotifyResult[]; skippedStaff: { name: string; why: string }[] };

/**
 * Weekly "count your van" push. OFF by default (Stock settings). Runs on the configured weekday and Perth hour,
 * skips weekends, WA public holidays and anyone on approved leave (app or ServiceM8), once per day.
 */
export async function runStockReminder(now = new Date(), opts: { force?: boolean; dryRun?: boolean; perthHour?: number } = {}): Promise<StockReminderResult> {
  const day = perthDay(now);
  const settings = await st("getSettings");
  const r = settings.reminder;
  if (!r.enabled && !opts.force) return { day, skipped: "reminder is off", sent: [], skippedStaff: [] };
  if (!opts.force && weekdayIndex(day) !== r.weekday) return { day, skipped: "not the reminder day", sent: [], skippedStaff: [] };
  if (!opts.force && opts.perthHour != null && opts.perthHour !== r.hour) return { day, skipped: "not the reminder hour", sent: [], skippedStaff: [] };
  if (!isWorkday(day) && !opts.force) return { day, skipped: publicHoliday(day) ? `public holiday (${publicHoliday(day)})` : "weekend", sent: [], skippedStaff: [] };
  if (!opts.dryRun && !opts.force && !(await st("onceFlag", `stock-reminder:${day}`))) return { day, skipped: "already ran", sent: [], skippedStaff: [] };
  const vans = (await st("listLocations")).filter((l) => l.kind === "van" && l.staffId);
  const leave = await ts("listLeave", { status: ["approved"], from: day, to: day });
  let sm8Leave: string[] = [];
  try {
    sm8Leave = await staffLeaveOn(day);
  } catch {
    sm8Leave = [];
  }
  const skippedStaff: { name: string; why: string }[] = [];
  const targets: { staffId: string; van: string; extra: string }[] = [];
  const month = day.slice(0, 7);
  for (const v of vans) {
    const a = accountById(v.staffId!);
    if (!a) continue;
    if (leave.some((l) => l.staffId === a.id)) skippedStaff.push({ name: a.name, why: "on leave (app)" });
    else if (a.sm8Uuid && sm8Leave.includes(a.sm8Uuid)) skippedStaff.push({ name: a.name, why: "on leave (ServiceM8)" });
    else {
      const due = await st("dueChecks", v.id, month);
      const extra = [due.toolCheck && "tool check", due.vanCheck && "van check"].filter(Boolean).join(" and ");
      targets.push({ staffId: a.id, van: v.name, extra });
    }
  }
  if (opts.dryRun) return { day, skipped: "", sent: targets.map((t) => ({ staffId: t.staffId, channel: "dry run", result: "would notify" })), skippedStaff };
  const sent: NotifyResult[] = [];
  for (const t of targets) {
    sent.push(
      ...(await notifyStaff([t.staffId], { title: "Count your van", body: `Quick stock count for ${t.van} before the weekend.${t.extra ? ` Monthly ${t.extra} also due.` : ""}`, url: "/stock/count", tag: `stock-${day}` }, "stock-count")),
    );
  }
  return { day, skipped: "", sent, skippedStaff };
}

/**
 * 7 am "tomorrow's restock" push to the office/workshop (admins) with the pick list. OFF by default
 * (Vans → Settings). Workdays only, once per day, only when there is something to pick.
 */
export async function runMorningPickList(now = new Date(), opts: { force?: boolean; dryRun?: boolean } = {}): Promise<{ day: string; skipped: string; lines: number; sent: NotifyResult[] }> {
  const day = perthDay(now);
  const settings = await st("getSettings");
  if (!settings.morningPickList.enabled && !opts.force) return { day, skipped: "morning pick list is off", lines: 0, sent: [] };
  if (!isWorkday(day) && !opts.force) return { day, skipped: publicHoliday(day) ? `public holiday (${publicHoliday(day)})` : "weekend", lines: 0, sent: [] };
  const pick = await st("pickList");
  const lines = pick.vans.reduce((n, v) => n + v.lines.length, 0);
  if (!lines) return { day, skipped: "nothing to pick", lines: 0, sent: [] };
  if (opts.dryRun) return { day, skipped: "", lines, sent: [] };
  if (!opts.force && !(await st("onceFlag", `morning-pick:${day}`))) return { day, skipped: "already ran", lines, sent: [] };
  const body = pick.vans.map((v) => `${v.locationName}: ${v.lines.length}`).join(" · ") + (pick.workshopShort.length ? ` · Workshop low on ${pick.workshopShort.length} (order)` : "");
  const sent = await notifyAdmins({ title: `Restock pick list: ${lines} line(s)`, body, url: "/admin/stock#pick", tag: `pick-${day}` }, "stock-pick");
  return { day, skipped: "", lines, sent };
}

export type RestockRunResult = { day: string; skipped: string; sent: NotifyResult[]; pushes: { staffId: string; items: number; isNew: boolean; message?: { title: string; body: string; url: string; tag: string } }[] };

/** One bundled push for a person's open restock reminders. */
const shortName = (t: string, n: number) => {
  const s = t.replace(/\s*\([^)]*\)/g, "").trim() || t;
  return s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, "")}…`;
};

export function restockMessage(list: RestockReminder[], isNew: boolean): { title: string; body: string; url: string; tag: string } {
  const first = list.slice(0, 3).map((r) => `${shortName(r.description, 40)} (${r.locationName}, ${r.kind === "out" ? "ran out" : "low"})`);
  const more = list.length > 3 ? ` +${list.length - 3} more` : "";
  return {
    title: list.length === 1 ? `Restock: ${shortName(list[0].description, 50)}` : `Restock: ${list.length} items still to restock`,
    body: `${isNew ? "" : "Still open: "}${first.join("; ")}${more}. Tap to mark restocked or ordered.`,
    url: "/stock/reminders",
    tag: "restock-reminders",
  };
}

/**
 * Repeating restock push (hourly cron + right after a reminder is raised). Inside the office window (default every
 * 2 hours, 7 am–5 pm Perth, Mon–Fri, not public holidays) each person gets ONE push listing their open reminders when
 * something is new for them or the repeat interval has passed. Drivers on approved leave are skipped.
 */
export async function runRestockReminders(now = new Date(), opts: { dryRun?: boolean } = {}): Promise<RestockRunResult> {
  const day = perthDay(now);
  try {
    const set = await st("getRestockSettings");
    if (set.skipHolidays && publicHoliday(day)) return { day, skipped: `public holiday (${publicHoliday(day)})`, sent: [], pushes: [] };
    const due = await st("dueRestockPushes", adminIds(), now);
    if (!due.inWindow) return { day, skipped: due.why, sent: [], pushes: [] };
    let pushes = due.pushes;
    if (pushes.length) {
      const leave = await ts("listLeave", { status: ["approved"], from: day, to: day }).catch(() => []);
      pushes = pushes.filter((p) => !leave.some((l) => l.staffId === p.staffId));
    }
    const summary = pushes.map((p) => ({ staffId: p.staffId, items: p.reminders.length, isNew: p.isNew, message: restockMessage(p.reminders, p.isNew) }));
    if (opts.dryRun) return { day, skipped: "", sent: [], pushes: summary };
    const sent: NotifyResult[] = [];
    for (const p of pushes) {
      sent.push(...(await notifyStaff([p.staffId], restockMessage(p.reminders, p.isNew), "stock-restock")));
      await st("markRestockPushed", p.staffId, p.reminders.map((r) => r.id), now.toISOString());
    }
    return { day, skipped: "", sent, pushes: summary };
  } catch (e) {
    return { day, skipped: `restock reminders failed: ${(e as Error).message}`, sent: [], pushes: [] };
  }
}
