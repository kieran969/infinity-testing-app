import { ValidationError } from "./types";
import { accountById, timesheetStaff, type Account } from "@/lib/accounts";
import { readEnv } from "@/lib/env";
import { notifyAdmins, notifyStaff, type NotifyResult } from "@/lib/push/notify";
import { smsConfigured } from "@/lib/sms/ghl";
import { blockLeave, unblockLeave } from "@/lib/servicem8/leave-block";
import { staffLeaveOn } from "@/lib/servicem8/client";
import type { LeaveInput } from "./core";
import { ts } from "./store";
import { isWorkday, perthDay, publicHoliday } from "./time";
import { LEAVE_LABEL, type Leave } from "./types";

export function dayHours(): number {
  const v = Number(readEnv("LEAVE_DAY_HOURS") || 7.6);
  return Number.isFinite(v) && v > 0 && v <= 12 ? v : 7.6;
}

const fmt = (d: string) => {
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y.slice(2)}`;
};
export const leaveRange = (l: Leave) => (l.startDay === l.endDay ? `${fmt(l.startDay)}${l.partDay ? ` (${l.hours}h)` : ""}` : `${fmt(l.startDay)}–${fmt(l.endDay)}`);

async function block(leave: Leave): Promise<void> {
  const account = accountById(leave.staffId);
  const result = await blockLeave(leave, { sm8Uuid: account?.sm8Uuid || "", name: account?.name || leave.staffId }, dayHours());
  await ts("setLeaveSm8", leave.id, result.status, result);
}

/** Staff request. Sick: approved now, office told, ServiceM8 blocked (flag). Others: pending, office told. */
export async function submitLeave(account: Account, input: LeaveInput): Promise<{ leave: Leave; notified: NotifyResult[] }> {
  const leave = await ts("requestLeave", account.id, input, dayHours());
  const label = LEAVE_LABEL[leave.type];
  let notified: NotifyResult[];
  if (leave.status === "approved") {
    await block(leave);
    notified = await notifyAdmins({ title: `${account.name}: sick`, body: `${account.name} is off sick ${leaveRange(leave)}.${leave.note ? ` "${leave.note.slice(0, 80)}"` : ""}`, url: "/admin?tab=leave", tag: `leave-${leave.id}` }, "leave-sick");
  } else {
    notified = await notifyAdmins({ title: `Leave request: ${account.name}`, body: `${label} leave ${leaveRange(leave)}. Tap to approve or decline.`, url: "/admin?tab=leave", tag: `leave-${leave.id}` }, "leave-request");
  }
  return { leave: (await ts("leave", leave.id))!, notified };
}

/** Office "Retry ServiceM8": re-run the block (approved) or the undo (cancelled). Idempotent. */
export async function resyncSm8(id: number): Promise<Leave> {
  const leave = await ts("leave", id);
  if (!leave) throw new ValidationError({ id: "Leave not found." });
  if (leave.status === "approved") await block(leave);
  else if (leave.status === "cancelled" || leave.status === "declined") {
    const undo = await unblockLeave(leave);
    if (leave.sm8Payload) await ts("setLeaveSm8", id, `cancelled: ${undo}`, { ...JSON.parse(leave.sm8Payload), status: `cancelled: ${undo}` });
  }
  return (await ts("leave", id))!;
}

export async function decide(actor: string, id: number, decision: "approved" | "declined", note?: string): Promise<Leave> {
  const leave = await ts("decideLeave", id, actor, decision, note);
  if (decision === "approved") await block(leave);
  const label = LEAVE_LABEL[leave.type];
  await notifyStaff(
    [leave.staffId],
    { title: `Leave ${decision}`, body: `Your ${label.toLowerCase()} leave ${leaveRange(leave)} was ${decision}.${note ? ` ${note.slice(0, 80)}` : ""}`, url: "/time/leave", tag: `leave-${leave.id}` },
    `leave-${decision}`,
  );
  return (await ts("leave", id))!;
}

export async function cancel(actor: string, isAdmin: boolean, id: number, reason?: string): Promise<Leave> {
  const leave = await ts("cancelLeave", id, actor, isAdmin, reason);
  const undo = await unblockLeave(leave);
  if (leave.sm8Payload) {
    const prev = JSON.parse(leave.sm8Payload);
    // created stays so a failed undo can be retried; status says what happened
    await ts("setLeaveSm8", id, `cancelled: ${undo}`, { ...prev, status: `cancelled: ${undo}` });
  }
  if (!isAdmin) await notifyAdmins({ title: "Leave cancelled", body: `${accountById(leave.staffId)?.name || leave.staffId} cancelled ${LEAVE_LABEL[leave.type].toLowerCase()} leave ${leaveRange(leave)}.`, url: "/admin?tab=leave" }, "leave-cancelled");
  return (await ts("leave", id))!;
}

export type ReminderKind = "in" | "out";

/** Mon–Fri 7:00 (check in) and 18:00 (check out) Perth. Skips WA public holidays and anyone on leave. */
export async function runReminders(kind: ReminderKind, now = new Date(), opts: { force?: boolean; dryRun?: boolean } = {}) {
  const day = perthDay(now);
  if (!isWorkday(day) && !opts.force) return { day, kind, skipped: publicHoliday(day) ? `public holiday (${publicHoliday(day)})` : "weekend", sent: [] as NotifyResult[], skippedStaff: [] as { name: string; why: string }[] };
  if (!opts.dryRun && !opts.force && !(await ts("once", `reminder:${day}:${kind}`))) return { day, kind, skipped: "already ran", sent: [], skippedStaff: [] };
  const staff = timesheetStaff();
  const entries = await ts("openEntries", day);
  const leave = await ts("listLeave", { status: ["approved"], from: day, to: day });
  let sm8Leave: string[] = [];
  try {
    sm8Leave = await staffLeaveOn(day);
  } catch {
    sm8Leave = [];
  }
  const skippedStaff: { name: string; why: string }[] = [];
  const targets: { id: string; both: boolean }[] = [];
  for (const s of staff) {
    if (leave.some((l) => l.staffId === s.id)) (skippedStaff.push({ name: s.name, why: "on leave (app)" }));
    else if (s.sm8Uuid && sm8Leave.includes(s.sm8Uuid)) skippedStaff.push({ name: s.name, why: "on leave (ServiceM8)" });
    else {
      const e = entries.find((x) => x.staffId === s.id);
      if (kind === "in" && !e?.startAt) targets.push({ id: s.id, both: false });
      else if (kind === "out" && !e?.endAt) targets.push({ id: s.id, both: !e?.startAt });
      else skippedStaff.push({ name: s.name, why: kind === "in" ? "checked in" : "checked out" });
    }
  }
  if (opts.dryRun) return { day, kind, skipped: "", sent: targets.map((t) => ({ staffId: t.id, channel: "dry run", result: "would notify" })), skippedStaff };
  const sent: NotifyResult[] = [];
  for (const t of targets) {
    const msg =
      kind === "in"
        ? { title: "Check in", body: "You haven't checked in – what time did you start?", url: `/time/late?kind=in&day=${day}`, tag: `in-${day}` }
        : t.both
          ? { title: "Timesheet", body: "You haven't recorded today – what time did you start and finish?", url: `/time/late?kind=both&day=${day}`, tag: `out-${day}` }
          : { title: "Check out", body: "You haven't checked out – what time did you finish?", url: `/time/late?kind=out&day=${day}`, tag: `out-${day}` };
    sent.push(...(await notifyStaff([t.id], msg, `reminder-${kind}`, { smsFallback: smsConfigured() })));
  }
  return { day, kind, skipped: "", sent, skippedStaff };
}
