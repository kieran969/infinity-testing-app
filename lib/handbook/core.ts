import type { SqlLike } from "@/lib/timesheets/core";
import { ValidationError } from "@/lib/timesheets/types";
import { chunkPage, searchChunks, type Chunk, type HandbookPage, type Hit } from "./search";

/**
 * The staff handbook, stored in the TimesheetStore Durable Object ("handbook.<method>"), never in git.
 * Uploaded by an admin (scripts/upload-handbook.mjs). Pages marked adminOnly (the questions checklist) are office-only.
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS handbook_pages (slug TEXT PRIMARY KEY, title TEXT NOT NULL, md TEXT NOT NULL, admin_only INTEGER DEFAULT 0, ord INTEGER DEFAULT 0, updated_at TEXT, updated_by TEXT)`,
];
export const MAX_PAGE = 200_000;
export const MAX_PAGES = 60;

export class HandbookCore {
  private chunks: Chunk[] | null = null;

  constructor(private sql: SqlLike, private clock: () => Date = () => new Date()) {
    for (const q of SCHEMA) this.sql.run(q);
  }

  /** Replace (default) or merge the pages. */
  put(pages: HandbookPage[], actor: string, replace = true): { count: number; slugs: string[]; updatedAt: string } {
    const issues: Record<string, string> = {};
    if (!Array.isArray(pages) || !pages.length) issues.pages = "No pages.";
    else if (pages.length > MAX_PAGES) issues.pages = `At most ${MAX_PAGES} pages.`;
    const seen = new Set<string>();
    for (const p of pages || []) {
      if (!p || typeof p.slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(p.slug)) issues[String(p?.slug)] = "Bad slug (a-z, 0-9, -).";
      else if (seen.has(p.slug)) issues[p.slug] = "Duplicate slug.";
      else if (typeof p.md !== "string" || !p.md.trim()) issues[p.slug] = "Empty page.";
      else if (p.md.length > MAX_PAGE) issues[p.slug] = "Page too large.";
      if (p?.slug) seen.add(p.slug);
    }
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const at = this.clock().toISOString();
    if (replace) this.sql.run(`DELETE FROM handbook_pages`);
    pages.forEach((p, i) => {
      const title = (p.title || p.md.match(/^#\s+(.+)$/m)?.[1] || p.slug).trim().slice(0, 200);
      this.sql.run(
        `INSERT OR REPLACE INTO handbook_pages (slug, title, md, admin_only, ord, updated_at, updated_by) VALUES (?,?,?,?,?,?,?)`,
        p.slug,
        title,
        p.md,
        p.adminOnly ? 1 : 0,
        Number.isFinite(p.order) ? p.order : i,
        at,
        actor,
      );
    });
    this.chunks = null;
    return { count: pages.length, slugs: pages.map((p) => p.slug), updatedAt: at };
  }

  private rows(admin: boolean): HandbookPage[] {
    return this.sql
      .all(`SELECT * FROM handbook_pages ${admin ? "" : "WHERE admin_only=0"} ORDER BY ord, slug`)
      .map((r) => ({ slug: String(r.slug), title: String(r.title), md: String(r.md), adminOnly: Number(r.admin_only) === 1, order: Number(r.ord), updatedAt: String(r.updated_at || "") }));
  }

  list(admin: boolean): { slug: string; title: string; adminOnly: boolean; summary: string; updatedAt: string }[] {
    return this.rows(admin).map((p) => ({
      slug: p.slug,
      title: p.title,
      adminOnly: p.adminOnly,
      updatedAt: p.updatedAt || "",
      summary: (p.md.split("\n").find((l) => l.trim() && !/^#|^\||^[-*]\s|^>/.test(l.trim())) || "").replace(/[*_`]/g, "").slice(0, 160),
    }));
  }

  get(slug: string, admin: boolean): HandbookPage | null {
    return this.rows(admin).find((p) => p.slug === slug) || null;
  }

  all(admin: boolean): HandbookPage[] {
    return this.rows(admin);
  }

  search(query: string, admin: boolean, limit = 5): Hit[] {
    if (!this.chunks) this.chunks = this.rows(true).flatMap(chunkPage);
    return searchChunks(this.chunks.filter((c) => admin || !c.adminOnly), String(query || "").slice(0, 300), Math.min(limit, 10));
  }

  /** Whole sections (for the assistant): the page's markdown cut at the matching heading. */
  section(slug: string, anchor: string, admin: boolean): Chunk | null {
    if (!this.chunks) this.chunks = this.rows(true).flatMap(chunkPage);
    return this.chunks.find((c) => c.slug === slug && c.anchor === anchor && (admin || !c.adminOnly)) || null;
  }

  /**
   * Excerpts for the assistant: the best matches for the question, the other step-by-step / who-does-what sections of the
   * best page (so a how-to is complete), plus the always-useful sections (who to call, decision rights). Capped in size.
   */
  context(query: string, admin: boolean, extraSlugs: string[] = []): Chunk[] {
    if (!this.chunks) this.chunks = this.rows(true).flatMap(chunkPage);
    const visible = this.chunks.filter((c) => admin || !c.adminOnly);
    const hits = searchChunks(visible, String(query || "").slice(0, 300), 5);
    const out: Chunk[] = [];
    const add = (c: Chunk | undefined) => c && !out.some((o) => o.slug === c.slug && o.anchor === c.anchor) && out.push(c);
    const strip = ({ slug, title, heading, anchor, text, adminOnly, pos }: Chunk) => ({ slug, title, heading, anchor, text, adminOnly, pos });
    if (hits[0]) {
      add(strip(hits[0]));
      for (const c of visible.filter((c) => c.slug === hits[0].slug && /step by step|who does what|deadline|checklist|stage \d/i.test(c.heading))) add(c);
    }
    for (const h of hits.slice(1, 4)) add(strip(h));
    // Extra pages (e.g. the warranty process + manufacturer playbook): their key sections, then what matches the question.
    const KEY = /golden rules|stage [23]|on-site fault checklist|deadlines cheat|evidence pack|brand by brand/i;
    for (const slug of extraSlugs) {
      const own = visible.filter((c) => c.slug === slug);
      for (const h of searchChunks(own, String(query || "").slice(0, 300), 2)) add(strip(h));
      for (const c of own.filter((c) => KEY.test(c.heading))) add(c);
    }
    for (const c of visible.filter((c) => c.slug === "decision-rights" && /who to call|decisions and who|escalate/i.test(c.heading))) add(c);
    let total = 0;
    return out.filter((c) => (total += c.text.length) < 40_000);
  }
}
