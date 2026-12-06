#!/usr/bin/env node
// Pushes the supplier product list (CSV) into the app's stock catalogue. The data is NOT in git (the repo is public).
// Signs in with the office APP_PIN from the environment (never printed). Re-run after a new price list.
//
// Usage: APP_PIN=... node scripts/upload-stock-catalogue.mjs [csv=/workspace/infinity-handbook/supplier-products.csv] [base-url] [--extra usage.csv] [--dry-run]
//   --extra: a second CSV (e.g. the "Usage by item" sheet saved as CSV) with Supplier, SKU, Description, Unit and a
//            "unit price" column. Rows whose SKU is already in the main list are skipped; the rest are added
//            (e.g. a second wholesaler's consumables), so every consumable on the van par list has a preferred supplier + price.
//   - Fixes rows where sku and description were swapped (sku has spaces, description looks like a code).
//   - One row per supplier + SKU: prefers the "current" price list, then the newest source date.
//   - Price = last known ex-GST price (falls back to price list, last invoice, last quote).
//   - Products no longer in the file are deactivated in the app (pars and history keep working).
import { readFileSync } from "node:fs";
import { officeCookie } from "./office-session.mjs";

const argv = process.argv.slice(2);
const extraAt = argv.indexOf("--extra");
const extraFile = extraAt >= 0 ? argv[extraAt + 1] : null;
const args = argv.filter((a, i) => a !== "--dry-run" && i !== extraAt && i !== extraAt + 1);
const dry = process.argv.includes("--dry-run");
const [file = "/workspace/infinity-handbook/supplier-products.csv", base = "https://infinity-testing-app.kieran-88b.workers.dev"] = args;

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") row.push(field), (field = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field), rows.push(row), (row = []), (field = "");
    } else field += c;
  }
  if (field || row.length) row.push(field), rows.push(row);
  return rows;
}

const looksLikeCode = (v) => /^[A-Za-z0-9][A-Za-z0-9._\/+-]{1,40}$/.test(v) && /\d|-/.test(v);
export function normaliseRow(r) {
  let sku = (r.sku || "").trim(), description = (r.description || "").trim();
  if (sku && description && /\s/.test(sku) && !/\s/.test(description) && looksLikeCode(description)) [sku, description] = [description, sku];
  if (!description) description = [r.brand, r.spec, sku].filter(Boolean).join(" ").trim();
  const d = description.toLowerCase();
  const unit = /(\/m\b|per m(etre|eter)?\b|\bpm\b)/.test(d) ? "m" : /\broll\b|\d+\s?m roll|\b100m\b/.test(d) ? "roll" : /\bbox\b/.test(d) ? "box" : /\b(bag|\d+\s?pcs?)\b/.test(d) ? "pack" : "each";
  const pick = [["last_price_ex_gst", r.last_price_source || "last price"], ["pricelist_price_ex_gst", r.pricelist_name || "price list"], ["last_invoice_price_ex_gst", "last invoice"], ["last_quoted_price_ex_gst", "last quote"]].find(([k]) => r[k] && Number.isFinite(Number(r[k])));
  const price = pick ? Math.round(Number(r[pick[0]]) * 100) / 100 : null;
  const when = r.last_price_doc ? "" : r.source_date || r.pricelist_date || "";
  return { supplier: (r.supplier || "").trim(), sku, description, brand: (r.brand || "").trim(), category: (r.category || "").trim(), unit, price, priceSource: pick ? `${pick[1]}${when ? ` ${when}` : ""}`.slice(0, 80) : "" };
}

const rows = parseCsv(readFileSync(file, "utf8"));
const head = rows[0].map((h) => h.trim());
const records = rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
const key = (x) => `${x.supplier.toLowerCase()}|${(x.sku || x.description).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
const best = new Map();
let swapped = 0;
for (const rec of records) {
  const n = normaliseRow(rec);
  if (n.sku !== (rec.sku || "").trim()) swapped++;
  if (!n.supplier || !n.description) continue;
  const rank = [rec.list_status === "current" ? 1 : 0, rec.source_date || "", n.price == null ? 0 : 1];
  const k = key(n);
  const cur = best.get(k);
  if (!cur || JSON.stringify(rank) > JSON.stringify(cur.rank)) best.set(k, { n, rank });
}
const catalogue = [...best.values()].map((x) => x.n);
if (extraFile) {
  const er = parseCsv(readFileSync(extraFile, "utf8"));
  const hi = er.findIndex((r) => r.some((c) => /^sku$/i.test(c.trim())) && r.some((c) => /^supplier$/i.test(c.trim())));
  if (hi < 0) throw new Error("--extra CSV needs Supplier and SKU columns.");
  const h = er[hi].map((x) => x.trim().toLowerCase());
  const col = (re) => h.findIndex((x) => re.test(x));
  const c = { supplier: col(/^supplier$/), sku: col(/^sku$/), description: col(/^description$/), unit: col(/^unit$/), type: col(/^(type|category)$/), price: col(/unit price/), src: col(/price source/) };
  const known = new Set(catalogue.map((x) => x.sku.toLowerCase()).filter(Boolean));
  let added = 0, skipped = 0;
  for (const r of er.slice(hi + 1)) {
    const supplier = (r[c.supplier] || "").trim(), sku = (r[c.sku] || "").trim();
    if (!supplier || !sku || !/^[A-Za-z]/.test(supplier)) continue;
    if (known.has(sku.toLowerCase())) { skipped++; continue; }
    const price = Number(r[c.price]);
    catalogue.push({ supplier, sku, description: (r[c.description] || sku).trim(), brand: "", category: c.type >= 0 ? (r[c.type] || "").trim() : "", unit: (r[c.unit] || "each").trim() || "each", price: Number.isFinite(price) && r[c.price] !== "" ? Math.round(price * 100) / 100 : null, priceSource: c.src >= 0 ? (r[c.src] || "").trim().slice(0, 80) : "usage sheet" });
    known.add(sku.toLowerCase());
    added++;
  }
  console.log(`--extra: ${added} products added, ${skipped} already in the main list.`);
}
const bySupplier = {};
for (const c of catalogue) bySupplier[c.supplier] = (bySupplier[c.supplier] || 0) + 1;
// Techs search for "glue" when they mean solvent cement.
for (const c of catalogue) if (/conduit cement|solvent cement/i.test(c.description) && !/glue/i.test(c.description)) c.description = c.description.replace(/(conduit|solvent) cement/i, (m) => `${m} / glue`);
console.log(`${records.length} rows -> ${catalogue.length} products (${swapped} sku/description swaps fixed, ${catalogue.filter((c) => c.price != null).length} priced).`);
console.log(Object.entries(bySupplier).map(([s, n]) => `  ${s}: ${n}`).join("\n"));
if (dry) process.exit(0);

const cookie = await officeCookie(base);
const res = await fetch(new URL("/api/admin/stock", base), {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie, "User-Agent": "infinity-upload/1" },
  body: JSON.stringify({ op: "catalogue", rows: catalogue, replace: true }),
});
const out = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`Upload failed (${res.status}):`, JSON.stringify(out.issues || out.error || out));
  process.exit(1);
}
console.log(`Catalogue: ${out.added} added, ${out.updated} updated, ${out.deactivated} deactivated (${out.total} active).`);
