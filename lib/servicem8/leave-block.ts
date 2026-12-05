import { createHash } from "crypto";
import type { Account } from "@/lib/accounts";
import { readEnv } from "@/lib/env";
import { apiBase, serviceMode } from "@/lib/mode";
import { daysBetween, isWorkday } from "@/lib/timesheets/time";
import { LEAVE_LABEL, type Leave } from "@/lib/timesheets/types";

/**
 * Marks staff unavailable in ServiceM8 when leave is approved (sick: straight away).
 * LEAVE_SM8_BLOCK = off (default) | availability | jobactivity. Never writes in mock mode.
 *
 * availability: POST /availability.json, the record type ServiceM8's Staff Leave add-on uses (the account already has
 *   "staff-annual-leave" records). It is in the API reference (createAvailabilities, scope manage_schedule), but ServiceM8
 *   staff said on the developer forum (May–Oct 2026) that Staff Leave is not a supported public API, so it could change.
 * jobactivity: the supported fallback. One scheduled booking (JobActivity, activity_was_scheduled=1) per working day on a
 *   dedicated "Staff leave" job (LEAVE_SM8_JOB_UUID), assigned to the staff member.
 */
export type BlockMode = "off" | "availability" | "jobactivity";

export function blockMode(): BlockMode {
  const v = (readEnv("LEAVE_SM8_BLOCK") || "off").toLowerCase();
  return v === "availability" || v === "jobactivity" ? v : "off";
}

const p2 = (n: number) => String(n).padStart(2, "0");
const DAY_START = "07:00";

function plusHours(hm: string, hours: number): string {
  const [h, m] = hm.split(":").map(Number);
  const total = h * 60 + m + Math.round(hours * 60);
  return `${p2(Math.min(23, Math.floor(total / 60)))}:${p2(total % 60)}`;
}

export type Sm8Write = { method: "POST"; path: string; body: Record<string, string | number> };

/** Fixed record uuid per leave + write, so a retry finds (and never duplicates) what an earlier try created. */
export function leaveRecordUuid(leaveId: number, n: number): string {
  const h = createHash("sha256").update(`infinity-app-leave:${leaveId}:${n}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function leaveWrites(leave: Leave, account: Pick<Account, "sm8Uuid" | "name">, mode: BlockMode, dayHours = 7.6): Sm8Write[] {
  const label = `${LEAVE_LABEL[leave.type]} leave`;
  const name = `${label} (Infinity App #${leave.id})`;
  const staff = account.sm8Uuid || "<staff uuid missing>";
  if (mode === "availability" || mode === "off") {
    const start = leave.partDay ? `${leave.startDay} ${DAY_START}:00` : `${leave.startDay} 00:00:00`;
    const end = leave.partDay ? `${leave.startDay} ${plusHours(DAY_START, leave.hours || 0)}:00` : `${leave.endDay} 23:59:59`;
    return [
      {
        method: "POST",
        path: "availability.json",
        body: { uuid: leaveRecordUuid(leave.id, 0), active: 1, regarding_object: "staff", regarding_object_uuid: staff, name, availability_type: "staff-annual-leave", start_timestamp: start, end_timestamp: end },
      },
    ];
  }
  const job = readEnv("LEAVE_SM8_JOB_UUID") || "<LEAVE_SM8_JOB_UUID not set>";
  return daysBetween(leave.startDay, leave.endDay)
    .filter(isWorkday)
    .map((d, i) => ({
      method: "POST" as const,
      path: "jobactivity.json",
      body: {
        uuid: leaveRecordUuid(leave.id, i),
        active: 1,
        job_uuid: job,
        staff_uuid: staff,
        start_date: `${d} ${DAY_START}:00`,
        end_date: `${d} ${plusHours(DAY_START, leave.partDay && leave.hours ? leave.hours : dayHours)}:00`,
        activity_was_scheduled: 1,
      },
    }));
}

export type BlockResult = { status: string; mode: BlockMode; writes: Sm8Write[]; created: string[] };

function auth(): Record<string, string> {
  const token = readEnv("SERVICEM8_ACCESS_TOKEN");
  return token ? { Authorization: `Bearer ${token}` } : { "X-API-Key": readEnv("SERVICEM8_API_KEY") || "" };
}

function saved(leave: Leave): BlockResult | null {
  try {
    return leave.sm8Payload ? (JSON.parse(leave.sm8Payload) as BlockResult) : null;
  } catch {
    return null;
  }
}

/**
 * Block approved leave in ServiceM8 (sick leave is approved on entry). Only approved leave is ever written.
 * Idempotent: each record has a fixed uuid; an existing active record is left alone, so retries never duplicate.
 * Off or mock: returns what it WOULD write.
 */
export async function blockLeave(leave: Leave, account: Pick<Account, "sm8Uuid" | "name">, dayHours = 7.6): Promise<BlockResult> {
  const mode = blockMode();
  const writes = leaveWrites(leave, account, mode === "off" ? "availability" : mode, dayHours);
  if (leave.status !== "approved") return { status: `not sent (leave is ${leave.status})`, mode, writes, created: [] };
  const before = saved(leave);
  if (before?.status === "blocked" && before.created.length === writes.length) return before;
  if (mode === "off") return { status: "not sent (LEAVE_SM8_BLOCK=off)", mode, writes, created: [] };
  if (serviceMode() === "mock") return { status: "mock (not sent)", mode, writes, created: [] };
  if (!account.sm8Uuid) return { status: "failed: no ServiceM8 staff uuid", mode, writes, created: [] };
  if (mode === "jobactivity" && !readEnv("LEAVE_SM8_JOB_UUID")) return { status: "failed: LEAVE_SM8_JOB_UUID not set", mode, writes, created: [] };
  const created: string[] = [];
  const object = mode === "jobactivity" ? "jobactivity" : "availability";
  for (const w of writes) {
    const uuid = String(w.body.uuid);
    const head = { ...auth(), Accept: "application/json" };
    const existing = await fetch(`${apiBase()}/${object}/${uuid}.json`, { method: "GET", headers: head });
    if (existing.ok) {
      const rec = (await existing.json().catch(() => ({}))) as { active?: string | number };
      if (String(rec.active) !== "1") {
        // Was undone earlier (e.g. cancelled then this is a retry of a fresh approval): switch it back on.
        const res = await fetch(`${apiBase()}/${object}/${uuid}.json`, { method: "POST", headers: { ...head, "Content-Type": "application/json" }, body: JSON.stringify(w.body) });
        if (!res.ok) return { status: `failed ${res.status} after ${created.length} of ${writes.length}`, mode, writes, created };
      }
      created.push(uuid);
      continue;
    }
    if (existing.status !== 404) return { status: `failed ${existing.status} (check) after ${created.length} of ${writes.length}`, mode, writes, created };
    const res = await fetch(`${apiBase()}/${w.path}`, { method: "POST", headers: { ...head, "Content-Type": "application/json" }, body: JSON.stringify(w.body) });
    if (!res.ok) return { status: `failed ${res.status} after ${created.length} of ${writes.length}`, mode, writes, created };
    created.push(res.headers.get("x-record-uuid") || uuid);
  }
  return { status: "blocked", mode, writes, created };
}

/** Undo a block (approved/sick leave cancelled): sets each created record to active:0. Safe to repeat. */
export async function unblockLeave(leave: Leave): Promise<string> {
  const mode = blockMode();
  const before = saved(leave);
  const uuids = (before?.created || []).filter(Boolean);
  if (!uuids.length) return "nothing to undo";
  if (mode === "off" || serviceMode() === "mock") return "not sent (flag off or mock)";
  const object = before?.mode === "jobactivity" ? "jobactivity" : "availability";
  let done = 0;
  for (const uuid of uuids) {
    const res = await fetch(`${apiBase()}/${object}/${uuid}.json`, { method: "POST", headers: { ...auth(), Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ active: 0 }) });
    if (res.ok) done++;
  }
  return done === uuids.length ? `undone (${done} set active:0)` : `undo failed: ${done} of ${uuids.length}`;
}
