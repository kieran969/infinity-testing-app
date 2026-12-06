import { createHash } from "crypto";

/** Fixed ServiceM8 record uuid per app action, so a replay finds (never duplicates) what an earlier try created. */
export function recordUuid(kind: string, clientId: string, n = 0): string {
  const h = createHash("sha256").update(`infinity-app-tech:${kind}:${clientId}:${n}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** ServiceM8 stores Perth local time "YYYY-MM-DD HH:MM:SS" (checked against x-platform-date-utc). */
export function sm8Time(at: Date | string | number): string {
  const d = new Date(new Date(at).getTime() + 8 * 3600_000);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

/** Back from ServiceM8 Perth time to ISO. Empty/zero dates give null. */
export function fromSm8Time(v: unknown): string | null {
  const s = v == null ? "" : String(v).trim();
  if (!s || s.startsWith("0000")) return null;
  const t = Date.parse(s.replace(" ", "T") + "+08:00");
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** The handle ServiceM8 notes use for @mentions: first + last, no spaces ("@SamExample"). */
export function mentionHandle(first: string, last: string): string {
  return `@${`${first}${last}`.replace(/[^A-Za-z0-9'-]/g, "")}`;
}

/** Validate a client id: short, safe characters. */
export function cleanClientId(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!/^[A-Za-z0-9._:-]{6,80}$/.test(s)) throw Object.assign(new Error("Missing or bad clientId."), { status: 400 });
  return s;
}
