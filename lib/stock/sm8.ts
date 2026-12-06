import { accounts } from "@/lib/accounts";
import { serviceMode } from "@/lib/mode";
import { sm8 } from "@/lib/servicem8/client";
import type { UsageLine } from "./core";

/**
 * Read-only ServiceM8 job-material pull. For each job material edited since the cursor we find the job's
 * scheduled tech (jobactivity.staff_uuid) and the material's item number (material.item_number).
 * Nothing is ever written to ServiceM8.
 */
const MAX_JOBS = 80;
const asText = (v: unknown) => (v == null ? "" : String(v));

export const MOCK_USAGE: UsageLine[] = [
  { uuid: "mock-jm-1", jobUuid: "job-10520", jobNumber: "10520", staffId: "sam-example", name: "MC4 connector pair (genuine, matched to panel)", code: "", qty: 4, at: "2026-12-04T03:00:00.000Z" },
  { uuid: "mock-jm-2", jobUuid: "job-10520", jobNumber: "10520", staffId: "sam-example", name: "Solar DC cable 4 mm² red", code: "", qty: 18, at: "2026-12-04T03:00:00.000Z" },
  { uuid: "mock-jm-3", jobUuid: "job-10520", jobNumber: "10520", staffId: "sam-example", name: "Installation of a 6.6kW solar PV system", code: "", qty: 1, at: "2026-12-04T03:00:00.000Z" },
  { uuid: "mock-jm-4", jobUuid: "job-10502", jobNumber: "10502", staffId: "sam-example", name: "Isolator DC 4P 1200V roof", code: "ISO-DC-4P", qty: 1, at: "2026-12-03T05:00:00.000Z" },
];

export type UsagePull = { lines: UsageLine[]; jobs: number; skipped: string; cursor: string };

export async function pullUsage(since: string | null, now = new Date()): Promise<UsagePull> {
  const cursor = now.toISOString();
  if (serviceMode() === "mock") return { lines: MOCK_USAGE, jobs: 2, skipped: "", cursor };
  const from = since || new Date(now.getTime() - 14 * 86400_000).toISOString();
  const sm8Time = new Date(new Date(from).getTime() + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
  const res = await sm8(`jobmaterial.json?%24filter=${encodeURIComponent(`edit_date gt '${sm8Time}'`)}`);
  if (!res.ok) return { lines: [], jobs: 0, skipped: `ServiceM8 job materials not readable (${res.status}).`, cursor: from };
  const rows = ((await res.json()) as Record<string, unknown>[]).filter((r) => asText(r.active) === "1" && Number(r.quantity) > 0);
  if (!rows.length) return { lines: [], jobs: 0, skipped: "", cursor };
  const codes = new Map<string, string>();
  const mres = await sm8(`material.json`);
  if (mres.ok) for (const m of (await mres.json()) as Record<string, unknown>[]) codes.set(asText(m.uuid), asText(m.item_number));
  const byStaffUuid = new Map(accounts().filter((a) => a.sm8Uuid).map((a) => [a.sm8Uuid, a.id]));
  const jobs = [...new Set(rows.map((r) => asText(r.job_uuid)))].slice(0, MAX_JOBS);
  const jobInfo = new Map<string, { number: string; staffId: string | null }>();
  for (const job of jobs) {
    let staffId: string | null = null;
    let number = "";
    try {
      const a = await sm8(`jobactivity.json?%24filter=${encodeURIComponent(`job_uuid eq '${job}'`)}`);
      if (a.ok) {
        const acts = ((await a.json()) as Record<string, unknown>[]).filter((x) => asText(x.active) === "1" && asText(x.activity_was_scheduled) === "1");
        acts.sort((x, y) => asText(y.start_date).localeCompare(asText(x.start_date)));
        for (const act of acts) {
          const id = byStaffUuid.get(asText(act.staff_uuid));
          if (id) {
            staffId = id;
            break;
          }
        }
      }
      const j = await sm8(`job/${job}.json`);
      if (j.ok) number = asText(((await j.json()) as Record<string, unknown>).generated_job_id);
    } catch {
      /* keep going: the line lands as "no van" */
    }
    jobInfo.set(job, { number, staffId });
  }
  const lines: UsageLine[] = rows
    .filter((r) => jobInfo.has(asText(r.job_uuid)))
    .map((r) => {
      const info = jobInfo.get(asText(r.job_uuid))!;
      return {
        uuid: asText(r.uuid), jobUuid: asText(r.job_uuid), jobNumber: info.number, staffId: info.staffId, name: asText(r.name).trim(),
        code: codes.get(asText(r.material_uuid)) || "", qty: Number(r.quantity), at: new Date(asText(r.edit_date).replace(" ", "T") + "+08:00").toISOString(),
      };
    });
  const truncated = jobs.length < new Set(rows.map((r) => asText(r.job_uuid))).size;
  return { lines, jobs: jobs.length, skipped: truncated ? `Only the first ${MAX_JOBS} jobs were read; sync again for the rest.` : "", cursor: truncated ? from : cursor };
}
