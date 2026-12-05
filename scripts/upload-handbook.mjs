#!/usr/bin/env node
// Pushes the staff handbook (a folder of .md files) to the app's Durable Object. Re-run after every edit.
// The content is NOT in git (the repo is public). Signs in with the office APP_PIN from the environment (never printed).
//
// Usage: APP_PIN=... node scripts/upload-handbook.mjs [folder=/workspace/infinity-handbook] [base-url]
//   - index.md goes first, then the files in "Contents" table order (else A-Z); questions-checklist.md is office-only.
//   - /workspace/warranty/manufacturer_playbook.md (the Warranty bot's) is added as the last page when it exists; the AI uses it for brand questions.
//   - Replaces the whole handbook (pages removed from the folder disappear from the app).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { officeCookie } from "./office-session.mjs";

const [dir = "/workspace/infinity-handbook", base = "https://infinity-testing-app.kieran-88b.workers.dev"] = process.argv.slice(2);
const ADMIN_ONLY = new Set(["questions-checklist"]);
const EXTRA = [{ file: "/workspace/warranty/manufacturer_playbook.md", slug: "manufacturer-playbook", adminOnly: false }];

const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
const indexMd = files.includes("index.md") ? readFileSync(join(dir, "index.md"), "utf8") : "";
const listed = [...indexMd.matchAll(/`([a-z0-9-]+)\.md`/g)].map((m) => m[1]);
const rank = (slug) => (slug === "index" ? -1 : listed.includes(slug) ? listed.indexOf(slug) : 1000);
const pages = files
  .map((f) => {
    const slug = basename(f, ".md").toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    const md = readFileSync(join(dir, f), "utf8");
    const title = (md.match(/^#\s+(.+)$/m)?.[1] || slug).replace(/[*_`]/g, "").trim();
    return { slug, title, md, adminOnly: ADMIN_ONLY.has(slug) };
  })
  .sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug));
for (const x of EXTRA) {
  if (!existsSync(x.file)) continue;
  const md = readFileSync(x.file, "utf8");
  pages.push({ slug: x.slug, title: (md.match(/^#\s+(.+)$/m)?.[1] || x.slug).replace(/[*_`]/g, "").trim(), md, adminOnly: x.adminOnly });
}
pages.forEach((p, i) => (p.order = i));

const cookie = await officeCookie(base);
const res = await fetch(new URL("/api/admin/handbook", base), {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie, "User-Agent": "infinity-upload/1" },
  body: JSON.stringify({ pages, replace: true }),
});
const out = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`Upload failed (${res.status}):`, JSON.stringify(out.issues || out.error || out));
  process.exit(1);
}
console.log(`Uploaded ${out.count} pages at ${out.updatedAt}:`);
for (const p of pages) console.log(`  ${String(p.order + 1).padStart(2)}. ${p.slug}${p.adminOnly ? " (office only)" : ""}`);
