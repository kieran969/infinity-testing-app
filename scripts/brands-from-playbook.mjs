#!/usr/bin/env node
// Builds the warranty brand-table override from the Warranty bot's playbook summary CSV
// (/workspace/warranty/manufacturer_summary.csv, written with manufacturer_playbook.md). Output stays outside the repo.
// Usage: node scripts/brands-from-playbook.mjs [csv] [out.json]  then  node scripts/upload-warranty-brands.mjs out.json
// Keeps the built-in evidence lists and claim windows (config/warranty/brands.ts); replaces route, term text, labour, return rule.
// termYears below is the conservative standard term (used for the in/out of warranty check); null = check by hand.
import { readFileSync, writeFileSync } from "node:fs";

const [csvPath = "/workspace/warranty/manufacturer_summary.csv", out = "/workspace/infinity-staff-roster/warranty-brands.json"] = process.argv.slice(2);

function parseCsv(text) {
  const rows = [];
  let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") row.push(cur), (cur = "");
    else if (c === "\n") row.push(cur), rows.push(row), (row = []), (cur = "");
    else if (c !== "\r") cur += c;
  }
  if (cur || row.length) row.push(cur), rows.push(row);
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}

// brand in CSV -> [key, display name, match regex, conservative termYears | undefined (keep built-in)]
const MAP = {
  Fronius: ["fronius", "Fronius", "fronius"],
  SMA: ["sma", "SMA", "\\bsma\\b|sunny\\s*(boy|tripower|island)", 5],
  Sungrow: ["sungrow", "Sungrow", "sun\\s*grow", 10],
  GoodWe: ["goodwe", "GoodWe", "good\\s*we"],
  Huawei: ["huawei", "Huawei", "huawei", 10],
  SolarEdge: ["solaredge", "SolarEdge", "solar\\s*edge"],
  Enphase: ["enphase", "Enphase", "enphase"],
  Growatt: ["growatt", "Growatt", "growatt", 5],
  "Solis (Ginlong)": ["solis", "Solis", "solis|ginlong"],
  FoxESS: ["foxess", "FoxESS", "fox\\s*-?\\s*ess", 10],
  Sofar: ["sofar", "Sofar", "sofar", 10],
  Sigenergy: ["sigenergy", "Sigenergy", "sigen(ergy|stor)?", 10],
  "Alpha ESS": ["alphaess", "Alpha ESS", "alpha\\s*-?\\s*ess"],
  Redback: ["redback", "Redback", "redback", 5],
  "Tesla Powerwall": ["tesla", "Tesla Powerwall", "tesla|powerwall", 10],
  iStore: ["istore", "iStore", "\\bistore\\b", 10],
  "Delta (solar)": ["delta", "Delta", "\\bdelta\\b", null],
  "Fimer/ABB/Power-One (legacy)": ["fimer", "Fimer / ABB / Power-One", "fimer|\\babb\\b|power-?one|aurora", 5],
  SAJ: ["saj", "SAJ", "\\bsaj\\b", 10],
  "BYD Battery-Box HVS/HVM": ["byd", "BYD Battery-Box", "\\bbyd\\b|battery-?box", 10],
  Pylontech: ["pylontech", "Pylontech", "pylon\\s*tech", 10],
};
const BUILT_IN = new Set(["goodwe", "sungrow", "fronius", "solaredge", "solis", "growatt", "saj", "alphaess", "redback", "kstar", "huawei", "enphase", "tesla"]);

const rows = parseCsv(readFileSync(csvPath, "utf8"));
const brands = [];
for (const r of rows) {
  const m = MAP[r.brand];
  if (!m) {
    console.error(`Skipped (no mapping): ${r.brand}`);
    continue;
  }
  const [key, name, match, termYears] = m;
  const contact = [r.portal_or_form_url, r.phone, r.email].filter(Boolean).join("; ");
  const row = {
    key,
    name,
    match,
    route: `${r.claim_channel}${contact ? ` (${contact})` : ""}${r.accreditation_or_account_needed ? `. Needs: ${r.accreditation_or_account_needed}` : ""}.`,
    termText: `${r.standard_warranty_au}${r.confidence && !/^P$/.test(r.confidence) ? ` [confidence ${r.confidence}]` : ""}`,
    labour: `${r.labour_fee_paid}${r.labour_amount_aud ? `: ${r.labour_amount_aud}` : ""}${r.gst_basis ? ` (${r.gst_basis})` : ""}${r.labour_claim_deadline ? `. Claim the fee: ${r.labour_claim_deadline}` : ""}.`,
    returnRule: r.faulty_unit_return_deadline || undefined,
    sources: [r.key_source_url].filter(Boolean),
    playbookGaps: r.gaps_unverified || undefined,
  };
  if (termYears !== undefined) row.termYears = termYears;
  if (!BUILT_IN.has(key)) Object.assign(row, { evidence: [], claimWindowDays: null, claimWindowText: "See the manufacturer playbook.", preApproval: false, termYears: termYears ?? null });
  brands.push(row);
}
writeFileSync(out, JSON.stringify(brands, null, 2), { mode: 0o600 });
console.log(`Wrote ${brands.length} brand rows to ${out}`);
