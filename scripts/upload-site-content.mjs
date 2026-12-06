#!/usr/bin/env node
// Upload the field content pack (fault codes, brand support, commissioning, stop-work) to the app server.
// Content lives outside the repo (default /workspace/infinity-content) and is stored server-side only.
// Usage: APP_PIN=... node scripts/upload-site-content.mjs [dir=/workspace/infinity-content] [base-url] [--replace]
// Skips the research scratch folder (work/: it holds customer data) and README files.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { officeCookie } from "./office-session.mjs";

const args = process.argv.slice(2);
const [dir = "/workspace/infinity-content", base = "https://infinity-testing-app.kieran-88b.workers.dev"] = args.filter((a) => !a.startsWith("--"));
const replace = args.includes("--replace");

const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    const rel = relative(dir, p);
    if (/^work(\/|$)/.test(rel) || n.startsWith(".")) continue;
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(json|md)$/.test(n) && !/^readme\.md$/i.test(n)) files.push({ name: rel.replace(/\\/g, "/"), body: readFileSync(p, "utf8") });
  }
})(dir);
// .md twins of .json files are the same content: send only the JSON.
const jsons = new Set(files.filter((f) => f.name.endsWith(".json")).map((f) => f.name.slice(0, -5)));
const send = files.filter((f) => !(f.name.endsWith(".md") && jsons.has(f.name.slice(0, -3))));

const cookie = await officeCookie(base);
// Send in batches to keep each request small.
let first = true;
for (let i = 0; i < send.length; i += 6) {
  const batch = send.slice(i, i + 6);
  const r = await fetch(new URL("/api/admin/site", base), { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "infinity-upload/1", Cookie: cookie }, body: JSON.stringify({ op: "content", files: batch, replace: replace && first }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Upload failed (${r.status}): ${JSON.stringify(body).slice(0, 300)}`);
  first = false;
  console.log(`uploaded ${batch.map((f) => f.name).join(", ")}`);
}
console.log(`done: ${send.length} file(s) from ${dir}`);
