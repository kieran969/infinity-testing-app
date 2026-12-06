import { accountById } from "@/lib/accounts";
import { readEnv } from "@/lib/env";
import { serviceMode } from "@/lib/mode";
import { getJob, sm8 } from "@/lib/servicem8/client";
import { MOCK_ACTIVITIES } from "@/lib/servicem8/mock-data";
import type { JobRecord } from "@/lib/servicem8/types";
import { addDays, perthDay } from "@/lib/timesheets/time";

/**
 * "My jobs" = ONLY active, scheduled ServiceM8 job activities for this staff member (jobactivity, read-only),
 * from today to today + `days`. Activities that started earlier but run into today (multi-day) count as today.
 * Never past days. No fallback to other jobs: a staff member with no ServiceM8 link, or a failed call, gets none.
 */
import { MY_JOBS_RULE } from "./myjobs-rule";
export { MY_JOBS_RULE, NOT_LINKED } from "./myjobs-rule";

export type MyActivity = { uuid: string; start: string; end: string; day: string };
export type MyJob = JobRecord & { start: string; end: string; day: string; today: boolean; done: boolean };
export type MyJobs = { rule: string; linked: boolean; from: string; to: string; jobs: MyJob[]; error?: string };

const ts = (d: string) => String(d || "").replace("T", " ").slice(0, 19);
/** "YYYY-MM-DD HH:MM:SS" Perth wall time → epoch ms. */
const perthMs = (t: string) => Date.parse(`${t.replace(" ", "T")}+08:00`);

/** The scheduled activities that overlap today..to, one per job (earliest), dated no earlier than today. Pure, for tests. */
export function pickActivities(rows: Record<string, unknown>[], sm8Uuid: string, today: string, to: string): MyActivity[] {
  const leaveJob = readEnv("LEAVE_SM8_JOB_UUID") || "";
  const seen = new Map<string, MyActivity>();
  for (const r of rows) {
    if (String(r.staff_uuid) !== sm8Uuid || String(r.active ?? "1") !== "1" || String(r.activity_was_scheduled) !== "1") continue;
    const job = String(r.job_uuid || "");
    if (!job || job === leaveJob) continue;
    const start = ts(String(r.start_date || ""));
    const end = ts(String(r.end_date || "")) || start;
    if (!start) continue;
    // overlap with [today 00:00, to 23:59]
    if (end.slice(0, 10) < today || start.slice(0, 10) > to) continue;
    const day = start.slice(0, 10) < today ? today : start.slice(0, 10);
    const a = { uuid: job, start, end, day };
    const cur = seen.get(job);
    if (!cur || a.day < cur.day || (a.day === cur.day && a.start < cur.start)) seen.set(job, a);
  }
  return [...seen.values()].sort((a, b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start));
}

function mockRows(now: Date): Record<string, unknown>[] {
  const today = perthDay(now);
  return MOCK_ACTIVITIES.map((m, i) => ({
    uuid: `act-${i}`, staff_uuid: m.staff, job_uuid: m.job, active: m.active === false ? 0 : 1, activity_was_scheduled: m.scheduled ? 1 : 0,
    start_date: `${addDays(today, m.startDay)} ${m.start}:00`, end_date: `${addDays(today, m.endDay)} ${m.end}:00`,
  }));
}

async function activityRows(sm8Uuid: string, today: string, to: string, now: Date): Promise<Record<string, unknown>[]> {
  if (serviceMode() === "mock") return mockRows(now);
  // end_date overlap (not start_date > today) so multi-day bookings that started earlier still show today.
  const filter = `staff_uuid eq '${sm8Uuid}' and active eq 1 and activity_was_scheduled eq 1 and end_date gt '${today} 00:00:00' and start_date lt '${addDays(to, 1)} 00:00:00'`;
  const res = await sm8(`jobactivity.json?%24filter=${encodeURIComponent(filter)}`);
  if (!res.ok) throw Object.assign(new Error(`ServiceM8 job activities failed (${res.status}).`), { status: res.status });
  const rows = (await res.json()) as Record<string, unknown>[];
  return Array.isArray(rows) ? rows : [];
}

/** Activities only (wholesaler list, offline): today + upcoming, scheduled to this staff member. */
export async function myJobUuids(staffId: string, now = new Date(), days = 7): Promise<{ uuid: string; start: string; day: string }[]> {
  const sm8Uuid = accountById(staffId)?.sm8Uuid;
  if (!sm8Uuid) return [];
  const today = perthDay(now);
  const to = addDays(today, days);
  return pickActivities(await activityRows(sm8Uuid, today, to, now), sm8Uuid, today, to).slice(0, 25);
}

const HIDE = /^(quote|unsuccessful|cancelled|canceled)$/i;

/** Full "My jobs" list with job details: completed / unsuccessful jobs dropped, except today's finished ones (marked done). */
export async function myJobs(staffId: string, now = new Date(), days = 7): Promise<MyJobs> {
  const today = perthDay(now);
  const to = addDays(today, days);
  const base = { rule: MY_JOBS_RULE, from: today, to };
  const sm8Uuid = accountById(staffId)?.sm8Uuid;
  if (!sm8Uuid) return { ...base, linked: false, jobs: [] };
  let acts: MyActivity[];
  try {
    acts = pickActivities(await activityRows(sm8Uuid, today, to, now), sm8Uuid, today, to).slice(0, 25);
  } catch (e) {
    return { ...base, linked: true, jobs: [], error: `Couldn't load your scheduled jobs from ServiceM8 (${(e as Error).message}). Try again with signal.` };
  }
  const jobs: MyJob[] = [];
  for (const a of acts) {
    const job = await getJob(a.uuid).catch(() => null);
    if (!job || job.active === false || HIDE.test(job.status)) continue;
    const isToday = a.day === today;
    const completed = /^completed$/i.test(job.status);
    if (completed && !isToday) continue;
    const done = completed || (isToday && perthMs(a.end) < now.getTime());
    jobs.push({ ...job, start: a.start, end: a.end, day: a.day, today: isToday, done });
  }
  // Today first (finished ones at the bottom of today), then upcoming days.
  jobs.sort((x, y) => x.day.localeCompare(y.day) || Number(x.done) - Number(y.done) || x.start.localeCompare(y.start));
  return { ...base, linked: true, jobs };
}
