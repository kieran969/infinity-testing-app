#!/usr/bin/env node
// Uploads the warranty brand table override (JSON array of brand rows) to the app's Durable Object.
// Usage: APP_PIN=... node scripts/upload-warranty-brands.mjs <brands.json> [https://app-url]
// Rows replace the built-in row with the same key (config/warranty/brands.ts); "match" is a regex string.
// An empty array [] goes back to the built-in table. Keep the JSON outside the public repo if it has anything private.
import { readFileSync } from "node:fs";
import { officeCookie } from "./office-session.mjs";

const [file, base = "https://infinity-testing-app.kieran-88b.workers.dev"] = process.argv.slice(2);
if (!file) {
  console.error("Usage: node scripts/upload-warranty-brands.mjs <brands.json> [base-url]");
  process.exit(2);
}
const brands = JSON.parse(readFileSync(file, "utf8"));
const cookie = await officeCookie(base);
const res = await fetch(new URL("/api/admin/warranty/brands", base), {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie, "User-Agent": "infinity-upload/1" },
  body: JSON.stringify({ brands }),
});
const out = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`Upload failed (${res.status}):`, JSON.stringify(out.issues || out.error || out));
  process.exit(1);
}
console.log(`Uploaded ${out.count} brand rows at ${out.updatedAt}.`);
