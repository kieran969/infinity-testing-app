#!/usr/bin/env node
/**
 * Build the STAFF_ACCOUNTS secret from a PRIVATE staff list + a ServiceM8 staff.json export.
 * Generates a random 6-digit PIN per person, stores only an HMAC of it (with PIN_PEPPER) in the accounts file,
 * and writes the plain PINs to a private file for the office to hand out. Prints no names, PINs or mobiles.
 *
 *   node scripts/make-staff-accounts.mjs --staff <private staff.json> --sm8 <private sm8-staff.json> \
 *        --pepper <private pepper file> --out <private accounts.json> --pins <private pins.txt> [--keep]
 *
 * staff file: [{ "name": "First Last", "sm8Name": "Name as in ServiceM8 (optional)", "role": "staff"|"admin", "timesheet": true }]
 * --keep reuses existing PINs from --pins for people already listed (so re-running doesn't change everyone's PIN).
 * See config/staff-accounts.example.json for the output shape (fake people only).
 */
import { createHmac, randomBytes, randomInt } from "crypto";
import { existsSync, readFileSync, writeFileSync } from "fs";

process.umask(0o077);
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : acc), []));
for (const k of ["staff", "sm8", "pepper", "out", "pins"]) if (!args[k]) throw new Error(`--${k} is required`);

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
if (!existsSync(args.pepper)) writeFileSync(args.pepper, randomBytes(32).toString("base64url"));
const pepper = readFileSync(args.pepper, "utf8").trim();
const hash = (pin) => createHmac("sha256", pepper).update(`infinity-pin:${pin}`).digest("base64url");

const people = JSON.parse(readFileSync(args.staff, "utf8"));
const sm8 = JSON.parse(readFileSync(args.sm8, "utf8")).filter((s) => String(s.active) === "1");
const old = new Map();
if (args.keep && existsSync(args.pins)) {
  for (const line of readFileSync(args.pins, "utf8").split("\n")) {
    const m = line.match(/^(.+?)\s{2,}(\d{6})\b/);
    if (m) old.set(m[1].trim(), m[2]);
  }
}
const used = new Set([...old.values()]);
const weak = (p) => /^(\d)\1+$/.test(p) || "0123456789".includes(p) || "9876543210".includes(p);
const newPin = () => {
  for (;;) {
    const p = String(randomInt(0, 1_000_000)).padStart(6, "0");
    if (!used.has(p) && !weak(p)) return used.add(p), p;
  }
};

const accounts = [];
const lines = [];
const problems = [];
for (const p of people) {
  const want = norm(p.sm8Name || p.name);
  const match = sm8.filter((s) => norm(`${s.first}${s.last}`) === want);
  if (match.length !== 1) problems.push(`${match.length} ServiceM8 matches for person #${accounts.length + 1}`);
  const s = match[0] || {};
  const pin = old.get(p.name) || newPin();
  accounts.push({ id: slug(p.name), name: p.name, role: p.role === "admin" ? "admin" : "staff", timesheet: p.timesheet !== false, mobile: String(s.mobile || ""), sm8Uuid: String(s.uuid || ""), pinHash: hash(pin) });
  lines.push(`${p.name.padEnd(22)}  ${pin}  ${p.role === "admin" ? "(admin / approver)" : ""}`.trimEnd());
}
writeFileSync(args.out, JSON.stringify(accounts));
writeFileSync(
  args.pins,
  [
    "Infinity App personal PINs - PRIVATE. Hand each person their own PIN only. Do not email this list around.",
    `Generated ${new Date().toISOString()} (UTC). Sign in at the app with the 6-digit PIN; the phone remembers it for 180 days.`,
    "Re-running the script with --keep keeps these PINs; without it everyone gets a new PIN and old logins stop.",
    "",
    ...lines,
    "",
  ].join("\n"),
);
console.log(JSON.stringify({ accounts: accounts.length, timesheet: accounts.filter((a) => a.timesheet).length, admins: accounts.filter((a) => a.role === "admin").length, withMobile: accounts.filter((a) => a.mobile).length, withSm8: accounts.filter((a) => a.sm8Uuid).length, problems }));
