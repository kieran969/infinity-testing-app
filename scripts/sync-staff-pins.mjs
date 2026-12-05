#!/usr/bin/env node
/**
 * Pull PIN resets made in the Office view and write them into the PRIVATE staff-pins.txt on the box.
 * The Worker only holds each new PIN encrypted to PIN_SYNC_PUBLIC_KEY; the matching private key stays on the box.
 *
 *   TIMESHEET_EXPORT_TOKEN=... node scripts/sync-staff-pins.mjs --key <private>/pin-sync-private.pem --pins <private>/staff-pins.txt [--url https://...]
 *
 * Prints only counts (never names or PINs).
 */
import { constants, createPrivateKey, privateDecrypt } from "crypto";
import { readFileSync, writeFileSync } from "fs";

process.umask(0o077);
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const url = (args.url || "https://infinity-testing-app.kieran-88b.workers.dev").replace(/\/$/, "");
const token = process.env.TIMESHEET_EXPORT_TOKEN;
if (!token || !args.key || !args.pins) throw new Error("Need TIMESHEET_EXPORT_TOKEN, --key and --pins");
const res = await fetch(`${url}/api/admin/staff/pin-sync`, { headers: { Authorization: `Bearer ${token}`, "User-Agent": "infinity-pin-sync" } });
if (!res.ok) throw new Error(`pin-sync ${res.status}`);
const { resets } = await res.json();
const key = createPrivateKey(readFileSync(args.key));
const fmt = (iso) => new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
let lines = readFileSync(args.pins, "utf8").split("\n");
let changed = 0;
let failed = 0;
for (const r of resets) {
  let p;
  try {
    p = JSON.parse(privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(r.cipher, "base64")).toString());
  } catch {
    failed++;
    continue;
  }
  const note = `(reset ${fmt(p.at)} AWST)`;
  const idx = lines.findIndex((l) => l.startsWith(p.name) && /\s{2}\d{6}\b/.test(l));
  const admin = idx >= 0 && /admin/.test(lines[idx]) ? "(admin / approver) " : "";
  const line = `${p.name.padEnd(22)}  ${p.pin}  ${admin}${note}`;
  if (idx >= 0 && lines[idx] === line) continue;
  if (idx >= 0) lines[idx] = line;
  else lines.splice(lines.length - 1, 0, line);
  changed++;
}
writeFileSync(args.pins, lines.join("\n"));
console.log(JSON.stringify({ resets: resets.length, updated: changed, unreadable: failed }));
