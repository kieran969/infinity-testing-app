import { createHmac, timingSafeEqual } from "crypto";
import example from "@/config/staff-accounts.example.json";
import { readEnv } from "./env";
import { serviceMode } from "./mode";

/**
 * Individual staff logins. The real list is the STAFF_ACCOUNTS Worker secret (never in this public repo):
 * [{ id, name, role: "admin" | "staff", timesheet, mobile, sm8Uuid, pinHash }]
 * pinHash = base64url(HMAC-SHA256(PIN_PEPPER, pin)). The pepper is a separate secret, so the hashes alone are useless.
 * Mock mode (no ServiceM8 key) uses config/staff-accounts.example.json, fake people with plain demo PINs.
 */
export type Role = "admin" | "staff";
export type Account = { id: string; name: string; role: Role; timesheet: boolean; mobile: string; sm8Uuid: string; pinHash: string };
export type PublicAccount = Omit<Account, "pinHash" | "mobile"> & { hasMobile: boolean };

export const OFFICE: Account = { id: "office", name: "Office (shared PIN)", role: "admin", timesheet: false, mobile: "", sm8Uuid: "", pinHash: "" };

function pepper(): string {
  return readEnv("PIN_PEPPER") || (serviceMode() === "mock" ? "mock-pepper" : "");
}

export function hashPin(pin: string, pep = pepper()): string {
  return createHmac("sha256", pep).update(`infinity-pin:${pin}`).digest("base64url");
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function parseAccounts(raw: string): Account[] {
  try {
    const rows = JSON.parse(raw) as Partial<Account & { pin?: string }>[];
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r && typeof r.name === "string" && r.name.trim())
      .map((r) => ({
        id: (r.id || slug(r.name!)).trim(),
        name: r.name!.trim(),
        role: r.role === "admin" ? "admin" : "staff",
        timesheet: r.timesheet !== false,
        mobile: String(r.mobile || ""),
        sm8Uuid: String(r.sm8Uuid || ""),
        pinHash: r.pinHash || (r.pin ? hashPin(String(r.pin)) : ""),
      }));
  } catch {
    return [];
  }
}

let cache: { raw: string; version: number; accounts: Account[] } | null = null;

/** PIN resets made in the Office view live in the timesheet Durable Object and win over STAFF_ACCOUNTS. */
let overrides = new Map<string, string>();
let overridesVersion = 0;
let overridesAt = 0;

export function setPinOverrides(rows: { staffId: string; pinHash: string }[]): void {
  overrides = new Map(rows.map((r) => [r.staffId, r.pinHash]));
  overridesVersion++;
  overridesAt = Date.now();
}

/** Re-read PIN resets (every 30 s per Worker instance, or now with force). Never throws. */
export async function refreshPinOverrides(force = false): Promise<void> {
  if (!force && overridesAt && Date.now() - overridesAt < 30_000) return;
  try {
    const { ts } = await import("./timesheets/store");
    setPinOverrides(await ts("pinOverrides"));
  } catch {
    overridesAt = Date.now(); // store unavailable: keep what we have, try again later
  }
}

export function accounts(): Account[] {
  const raw = readEnv("STAFF_ACCOUNTS") || (serviceMode() === "mock" ? JSON.stringify(example) : "");
  if (!raw) return [];
  if (cache?.raw !== raw || cache.version !== overridesVersion) {
    cache = { raw, version: overridesVersion, accounts: parseAccounts(raw).map((a) => (overrides.has(a.id) ? { ...a, pinHash: overrides.get(a.id)! } : a)) };
  }
  return cache.accounts;
}

const WEAK = (p: string) => /^(\d)\1+$/.test(p) || "01234567890".includes(p) || "98765432109".includes(p);

/** A fresh random 6-digit PIN that no other account uses. */
export function newPin(): string {
  const hashes = new Set(accounts().map((a) => a.pinHash));
  for (;;) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0];
    if (n >= 4_294_000_000) continue; // keep it uniform
    const p = String(n % 1_000_000).padStart(6, "0");
    if (!WEAK(p) && !hashes.has(hashPin(p))) return p;
  }
}

export function accountById(id: string): Account | undefined {
  if (id === OFFICE.id) return OFFICE;
  return accounts().find((a) => a.id === id);
}

export function timesheetStaff(): Account[] {
  return accounts().filter((a) => a.timesheet);
}

export function admins(): Account[] {
  return accounts().filter((a) => a.role === "admin");
}

/** Account for a typed PIN (one HMAC, constant-time compare against each hash). */
export function accountForPin(pin: string): Account | undefined {
  if (!/^\d{6}$/.test(pin) || !pepper()) return undefined;
  const h = Buffer.from(hashPin(pin));
  let hit: Account | undefined;
  for (const a of accounts()) {
    const b = Buffer.from(a.pinHash);
    if (b.length === h.length && timingSafeEqual(b, h)) hit = a;
  }
  return hit;
}

/** Short fingerprint of the PIN hash, put in the session so a regenerated PIN signs that person out. */
export function pinVersion(a: Account): string {
  return a.pinHash ? a.pinHash.slice(0, 8) : "office";
}

export function publicAccount(a: Account): PublicAccount {
  return { id: a.id, name: a.name, role: a.role, timesheet: a.timesheet, sm8Uuid: a.sm8Uuid, hasMobile: !!a.mobile };
}

export function demoAccounts(): { name: string; pin: string; role: string }[] | null {
  if (serviceMode() !== "mock" || readEnv("STAFF_ACCOUNTS")) return null;
  return (example as { name: string; pin: string; role: string }[]).map((e) => ({ name: e.name, pin: e.pin, role: e.role }));
}
