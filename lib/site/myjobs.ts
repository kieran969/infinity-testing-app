import { accountById } from "@/lib/accounts";
import { serviceMode } from "@/lib/mode";
import { sm8 } from "@/lib/servicem8/client";
import { addDays, perthDay } from "@/lib/timesheets/time";

/** Jobs scheduled to this tech today and the next `days` days (ServiceM8 jobactivity, read-only). */
export async function myJobUuids(staffId: string, now = new Date(), days = 7): Promise<{ uuid: string; start: string }[]> {
  if (serviceMode() === "mock") return [{ uuid: "job-10482", start: `${perthDay(now)} 07:30:00` }, { uuid: "job-10490", start: `${addDays(perthDay(now), 1)} 08:00:00` }, { uuid: "job-10530", start: `${addDays(perthDay(now), 2)} 09:00:00` }];
  const sm8Uuid = accountById(staffId)?.sm8Uuid;
  if (!sm8Uuid) return [];
  const from = perthDay(now);
  const to = addDays(from, days);
  const filter = `staff_uuid eq '${sm8Uuid}' and start_date gt '${from} 00:00:00' and active eq 1`;
  const res = await sm8(`jobactivity.json?%24filter=${encodeURIComponent(filter)}`);
  if (!res.ok) return [];
  const rows = (await res.json()) as Record<string, unknown>[];
  const seen = new Map<string, string>();
  for (const r of rows) {
    const start = String(r.start_date || "");
    if (String(r.activity_was_scheduled) !== "1" || start.slice(0, 10) > to) continue;
    const job = String(r.job_uuid || "");
    if (job && (!seen.has(job) || start < seen.get(job)!)) seen.set(job, start);
  }
  return [...seen].map(([uuid, start]) => ({ uuid, start })).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 15);
}
