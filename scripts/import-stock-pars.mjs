#!/usr/bin/env node
// Imports van/workshop par levels from a CSV (location, item/sku, description, unit, min, target, bin) into the app.
// The data is NOT in git. Signs in with the office APP_PIN from the environment (never printed).
// Always previews first; add --apply to save.
//
// Usage: APP_PIN=... node scripts/import-stock-pars.mjs pars.csv [base-url] [--replace] [--suggested] [--apply]
//   --replace    removes lines (e.g. the generic suggested kit) for each location in the file that aren't in the file
//   --suggested  keeps the "suggested — edit me" marker on the imported lines
import { readFileSync } from "node:fs";
import { officeCookie } from "./office-session.mjs";

const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith("--")));
const [file, base = "https://infinity-testing-app.kieran-88b.workers.dev"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!file) throw new Error("Usage: import-stock-pars.mjs pars.csv [base-url] [--replace] [--suggested] [--apply]");
const csv = readFileSync(file, "utf8");
const cookie = await officeCookie(base);
const send = async (dryRun) => {
  const res = await fetch(new URL("/api/admin/stock", base), {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, "User-Agent": "infinity-upload/1" },
    body: JSON.stringify({ op: "pars-csv", csv, replace: flags.has("--replace"), suggested: flags.has("--suggested"), dryRun }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Import failed (${res.status}):`, JSON.stringify(out.issues || out.error || out));
    process.exit(1);
  }
  return out;
};
const p = await send(true);
const actions = p.plan.reduce((m, x) => ((m[x.action] = (m[x.action] || 0) + 1), m), {});
console.log(`Preview: ${p.plan.length} rows OK ${JSON.stringify(actions)}, ${p.created} new items, ${p.issues.length} issue(s).`);
for (const l of p.locations) console.log(`  ${l.name}: ${p.plan.filter((x) => x.location === l.name).length} lines${flags.has("--replace") ? `, ${l.dropped} old lines removed` : ""}`);
for (const i of p.issues) console.log(`  ! ${i}`);
if (!flags.has("--apply")) process.exit(0);
const r = await send(false);
console.log(`Applied: ${r.saved} pars saved, ${r.created} items created, ${r.removed} removed.`);
