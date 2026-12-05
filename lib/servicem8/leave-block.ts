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

export function leaveWrites(leave: Leave, account: Pick<Account, "sm8Uuid" | "name">, mode: BlockMode, dayHours = 7.6): Sm8Write[] {
  const label = `${LEAVE_LABEL[leave.type]} leave`;
  const name = `${label} - ${account.name} (Infinity App #${leave.id})`;
  const staff = account.sm8Uuid || "<staff uuid missing>";
  if (mode === "availability" || mode === "off") {
    const start = leave.partDay ? `${leave.startDay} ${DAY_START}:00` : `${leave.startDay} 00:00:00`;
    const end = leave.partDay ? `${leave.startDay} ${plusHours(DAY_START, leave.hours || 0)}:00` : `${leave.endDay} 23:59:59`;
    return [
      {
        method: "POST",
        path: "availability.json",
        body: { active: 1, regarding_object: "staff", regarding_object_uuid: staff, name, availability_type: "staff-annual-leave", start_timestamp: start, end_timestamp: end },
      },
    ];
  }
  const job = readEnv("LEAVE_SM8_JOB_UUID") || "<LEAVE_SM8_JOB_UUID not set>";
  return daysBetween(leave.startDay, leave.endDay)
    .filter(isWorkday)
    .map((d) => ({
      method: "POST" as const,
      path: "jobactivity.json",
      body: {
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

/** Off or mock: returns what it WOULD write. Live and flag on: writes and returns the new record uuids. */
export async function blockLeave(leave: Leave, account: Pick<Account, "sm8Uuid" | "name">, dayHours = 7.6): Promise<BlockResult> {
  const mode = blockMode();
  const writes = leaveWrites(leave, account, mode === "off" ? "availability" : mode, dayHours);
  if (mode === "off") return { status: "not sent (LEAVE_SM8_BLOCK=off)", mode, writes, created: [] };
  if (serviceMode() === "mock") return { status: "mock (not sent)", mode, writes, created: [] };
  if (!account.sm8Uuid) return { status: "failed: no ServiceM8 staff uuid", mode, writes, created: [] };
  if (mode === "jobactivity" && !readEnv("LEAVE_SM8_JOB_UUID")) return { status: "failed: LEAVE_SM8_JOB_UUID not set", mode, writes, created: [] };
  const created: string[] = [];
  const key = readEnv("SERVICEM8_API_KEY");
  const token = readEnv("SERVICEM8_ACCESS_TOKEN");
  const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : { "X-API-Key": key || "" };
  for (const w of writes) {
    const res = await fetch(`${apiBase()}/${w.path}`, { method: "POST", headers: { ...auth, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(w.body) });
    if (!res.ok) return { status: `failed ${res.status} after ${created.length} of ${writes.length}`, mode, writes, created };
    created.push(res.headers.get("x-record-uuid") || "");
  }
  return { status: "blocked", mode, writes, created };
}

/** Undo a block (leave cancelled after approval): sets the created records inactive. Same flag rules. */
export async function unblockLeave(leave: Leave): Promise<string> {
  const mode = blockMode();
  let saved: BlockResult | null = null;
  try {
    saved = leave.sm8Payload ? (JSON.parse(leave.sm8Payload) as BlockResult) : null;
  } catch {
    saved = null;
  }
  if (!saved?.created?.length) return "nothing to undo";
  if (mode === "off" || serviceMode() === "mock") return "not sent (flag off or mock)";
  const path = saved.mode === "jobactivity" ? "jobactivity" : "availability";
  const key = readEnv("SERVICEM8_API_KEY");
  const token = readEnv("SERVICEM8_ACCESS_TOKEN");
  const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : { "X-API-Key": key || "" };
  let done = 0;
  for (const uuid of saved.created.filter(Boolean)) {
    const res = await fetch(`${apiBase()}/${path}/${uuid}.json`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ active: 0 }) });
    if (res.ok) done++;
  }
  return `undone ${done} of ${saved.created.length}`;
}
