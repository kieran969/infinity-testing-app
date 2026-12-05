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

let cache: { raw: string; accounts: Account[] } | null = null;

export function accounts(): Account[] {
  const raw = readEnv("STAFF_ACCOUNTS");
  if (!raw) return serviceMode() === "mock" ? parseAccounts(JSON.stringify(example)) : [];
  if (cache?.raw !== raw) cache = { raw, accounts: parseAccounts(raw) };
  return cache.accounts;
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
