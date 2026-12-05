/**
 * Read-only ServiceM8 cross-check for the office week view.
 *
 * ServiceM8's API has NO staff GPS history: staff.json only holds the latest lat/lng + geo_timestamp, and the Shift GPS
 * report (iOS breadcrumb trail) is not in the API. What the API does keep historically:
 *   - stafftimeevent.json: CLOCK_ON / CLOCK_OFF / LUNCH_* times (no location)
 *   - jobactivity.json with activity_was_recorded=1: real job check-in / check-out times, and the job's own lat/lng
 *     (job.json, geocoded job address) gives a place for those.
 * So for each app check-in/out we show the nearest of those ServiceM8 records and flag > 30 min or > 1 km apart.
 * GET requests only; nothing is ever written to ServiceM8 from here.
 */
import { readEnv } from "@/lib/env";
import { apiBase, serviceMode } from "@/lib/mode";
import type { Gps } from "@/lib/timesheets/types";
import { addDays, perthInstant, weekDays } from "@/lib/timesheets/time";

export type Sm8Event = { staffUuid: string; at: string; kind: "clock-on" | "clock-off" | "job-in" | "job-out"; jobNumber?: string; lat?: number; lng?: number };
export type CrossCheck = { at: string; kind: Sm8Event["kind"]; label: string; minutesOff: number; km: number | null; jobNumber?: string; mismatch: boolean; why: string };

export const MAX_MINUTES = 30;
export const MAX_KM = 1;

/** ServiceM8 timestamps are in the account timezone (Perth): "YYYY-MM-DD HH:MM:SS". */
export function sm8Instant(ts: string): string {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(ts || "") || ts.startsWith("0000")) return "";
  try {
    return perthInstant(ts.slice(0, 10), ts.slice(11, 16));
  } catch {
    return "";
  }
}

export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const LABEL: Record<Sm8Event["kind"], string> = { "clock-on": "SM8 clock on", "clock-off": "SM8 clock off", "job-in": "SM8 job check-in", "job-out": "SM8 job check-out" };

/** Nearest ServiceM8 record (same Perth day) to an app check-in or check-out. */
export function nearestCheck(appAt: string | null, gps: Gps | null, which: "in" | "out", events: Sm8Event[]): CrossCheck | null {
  if (!appAt) return null;
  const kinds = which === "in" ? ["clock-on", "job-in"] : ["clock-off", "job-out"];
  const t = Date.parse(appAt);
  const day = new Date(t + 8 * 3600_000).toISOString().slice(0, 10);
  const pool = events.filter((e) => kinds.includes(e.kind) && new Date(Date.parse(e.at) + 8 * 3600_000).toISOString().slice(0, 10) === day);
  if (!pool.length) return null;
  pool.sort((a, b) => Math.abs(Date.parse(a.at) - t) - Math.abs(Date.parse(b.at) - t));
  const e = pool[0];
  const minutesOff = Math.round((Date.parse(e.at) - t) / 60000);
  const km = gps && e.lat != null && e.lng != null ? Math.round(kmBetween(gps, { lat: e.lat, lng: e.lng }) * 10) / 10 : null;
  const why: string[] = [];
  if (Math.abs(minutesOff) > MAX_MINUTES) why.push(`${Math.abs(minutesOff)} min ${minutesOff < 0 ? "earlier" : "later"} in ServiceM8`);
  if (km != null && km > MAX_KM) why.push(`${km} km from the app GPS`);
  return { at: e.at, kind: e.kind, label: LABEL[e.kind], minutesOff, km, jobNumber: e.jobNumber, mismatch: why.length > 0, why: why.join(", ") };
}

/** Fake ServiceM8 history for mock mode / screenshots (fake staff only). */
export function mockEvents(monday: string): Sm8Event[] {
  const out: Sm8Event[] = [];
  for (const day of weekDays(monday).slice(0, 5)) {
    out.push({ staffUuid: "mock-staff-sam", at: perthInstant(day, "06:58"), kind: "clock-on" });
    out.push({ staffUuid: "mock-staff-sam", at: perthInstant(day, "07:32"), kind: "job-in", jobNumber: "1001", lat: -31.9505, lng: 115.8605 });
    out.push({ staffUuid: "mock-staff-sam", at: perthInstant(day, "15:31"), kind: "clock-off" });
    out.push({ staffUuid: "mock-staff-alex", at: perthInstant(day, "06:05"), kind: "clock-on" });
    out.push({ staffUuid: "mock-staff-alex", at: perthInstant(day, "06:40"), kind: "job-in", jobNumber: "1002", lat: -32.0569, lng: 115.7439 });
    out.push({ staffUuid: "mock-staff-alex", at: perthInstant(day, "14:10"), kind: "job-out", jobNumber: "1002", lat: -32.0569, lng: 115.7439 });
  }
  return out;
}

const jobCache = new Map<string, { n: string; lat?: number; lng?: number }>();

async function get(path: string): Promise<Record<string, unknown>[] | Record<string, unknown>> {
  const token = readEnv("SERVICEM8_ACCESS_TOKEN");
  const key = readEnv("SERVICEM8_API_KEY");
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : { "X-API-Key": key || "", Accept: "application/json" };
  const res = await fetch(`${apiBase()}/${path}`, { method: "GET", headers });
  if (!res.ok) throw new Error(`ServiceM8 ${path.split("?")[0]} ${res.status}`);
  return res.json();
}

const num = (v: unknown) => (v == null || v === "" || Number(v) === 0 ? undefined : Number(v));

/** ServiceM8 clock and recorded job events for a week (GET only). */
export async function sm8WeekEvents(monday: string, staffUuids: string[]): Promise<Sm8Event[]> {
  if (serviceMode() === "mock") return mockEvents(monday);
  const want = new Set(staffUuids.filter(Boolean));
  const from = `${addDays(monday, -1)} 23:59:59`;
  const to = `${addDays(monday, 7)} 00:00:00`;
  const f = (s: string) => `%24filter=${encodeURIComponent(s)}`;
  const [times, acts] = await Promise.all([
    get(`stafftimeevent.json?${f(`timestamp gt '${from}' and timestamp lt '${to}' and active eq 1`)}`) as Promise<Record<string, unknown>[]>,
    get(`jobactivity.json?${f(`start_date gt '${from}' and start_date lt '${to}' and active eq 1`)}`) as Promise<Record<string, unknown>[]>,
  ]);
  const out: Sm8Event[] = [];
  for (const r of times) {
    const staffUuid = String(r.staff_uuid || "");
    if (!want.has(staffUuid)) continue;
    const kind = r.event_name === "CLOCK_ON" ? "clock-on" : r.event_name === "CLOCK_OFF" ? "clock-off" : null;
    const at = sm8Instant(String(r.timestamp || ""));
    if (kind && at) out.push({ staffUuid, at, kind });
  }
  const recorded = acts.filter((r) => String(r.activity_was_recorded) === "1" && want.has(String(r.staff_uuid || "")));
  const jobUuids = [...new Set(recorded.map((r) => String(r.job_uuid || "")))].filter((u) => u && !jobCache.has(u)).slice(0, 60);
  await Promise.all(
    jobUuids.map(async (u) => {
      try {
        const j = (await get(`job/${u}.json`)) as Record<string, unknown>;
        jobCache.set(u, { n: String(j.generated_job_id || ""), lat: String(j.geo_is_valid) === "1" ? num(j.lat) : undefined, lng: String(j.geo_is_valid) === "1" ? num(j.lng) : undefined });
      } catch {
        jobCache.set(u, { n: "" });
      }
    }),
  );
  for (const r of recorded) {
    const j = jobCache.get(String(r.job_uuid || "")) || { n: "" };
    const base = { staffUuid: String(r.staff_uuid), jobNumber: j.n || undefined, lat: j.lat, lng: j.lng };
    const inAt = sm8Instant(String(r.start_date || ""));
    const outAt = sm8Instant(String(r.end_date || ""));
    if (inAt) out.push({ ...base, at: inAt, kind: "job-in" });
    if (outAt) out.push({ ...base, at: outAt, kind: "job-out" });
  }
  return out;
}
