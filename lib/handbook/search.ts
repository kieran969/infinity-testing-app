import { parseMarkdown, plain, slugify } from "./markdown";

export type HandbookPage = { slug: string; title: string; md: string; adminOnly: boolean; order: number; updatedAt?: string };
export type Chunk = { slug: string; title: string; heading: string; anchor: string; text: string; adminOnly: boolean; pos?: number };
export type Hit = Chunk & { score: number; snippet: string };

const STOP = new Set(
  "a an and are as at be by can do does for from get go has have how i if in into is it me my of on or our should so that the their them then there this to up us was we what when where which who whom why will with you your do does did am".split(" "),
);

/** Field shorthand → handbook words. */
const SYNONYMS: Record<string, string[]> = {
  noc: ["notice", "completion", "enotice"],
  esc: ["electrical", "safety", "certificate", "enotice"],
  stc: ["stcs", "greendeal", "certificates"],
  stcs: ["stc", "greendeal"],
  greendeal: ["green", "deal", "stc"],
  rrn: ["retailer", "reference", "synergy"],
  pfm: ["programmed", "loc8"],
  loc8: ["programmed", "pfm"],
  wp: ["western", "power"],
  discount: ["discounts", "approve", "approves", "decision"],
  approve: ["approves", "approval", "decision", "rights"],
  approves: ["approve", "approval", "decision", "rights"],
  lodge: ["lodging", "lodgement", "submit"],
  warranty: ["warranty", "claim", "claims", "rma"],
  ute: ["vehicle", "vehicles"],
  van: ["vehicle", "vehicles"],
  incident: ["incidents", "injury", "worksafe"],
  price: ["pricing", "prices", "cost"],
};

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9$]+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function stem(t: string): string {
  return t.length > 4 ? t.replace(/(ing|ed|es|s)$/, "") : t;
}

/** One chunk per ## / ### section (the intro before the first ## is its own chunk). */
export function chunkPage(page: HandbookPage): Chunk[] {
  const lines = page.md.replace(/\r\n?/g, "\n").split("\n");
  const out: Chunk[] = [];
  let heading = "";
  let anchor = "";
  let buf: string[] = [];
  const used = new Map<string, number>();
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text) out.push({ slug: page.slug, title: page.title, heading: heading || page.title, anchor, text: text.slice(0, 6000), adminOnly: page.adminOnly, pos: out.length });
    buf = [];
  };
  let first = true;
  for (const line of lines) {
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h && h[1].length === 1 && first) {
      first = false;
      continue;
    }
    if (h && h[1].length >= 2) {
      flush();
      heading = plain(h[2]);
      const base = slugify(h[2]);
      const n = used.get(base) || 0;
      used.set(base, n + 1);
      anchor = n ? `${base}-${n}` : base;
      // parseMarkdown numbers duplicate headings across all levels; keep ids in step with it.
      buf.push(line);
      continue;
    }
    buf.push(line);
  }
  flush();
  // Align anchors with the ids the page renderer gives headings.
  const ids = parseMarkdown(page.md).filter((b) => b.type === "h") as { text: string; id: string }[];
  for (const c of out) {
    const match = ids.find((b) => plain(b.text) === c.heading);
    if (match) c.anchor = match.id;
  }
  return out;
}

export function searchChunks(chunks: Chunk[], query: string, limit = 5): Hit[] {
  const raw = tokens(query);
  const terms = [...new Set(raw.flatMap((t) => [t, ...(SYNONYMS[t] || [])]).map(stem))];
  if (!terms.length) return [];
  const docs = chunks.map((c) => ({
    c,
    head: tokens(`${c.title} ${c.heading}`).map(stem),
    body: tokens(c.text).map(stem),
  }));
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set([...d.head, ...d.body])) df.set(t, (df.get(t) || 0) + 1);
  const N = docs.length || 1;
  const hits: Hit[] = [];
  for (const d of docs) {
    let score = 0;
    let matched = 0;
    for (const t of terms) {
      const idf = Math.log(1 + N / (1 + (df.get(t) || 0)));
      const inHead = d.head.filter((x) => x === t).length;
      const inBody = d.body.filter((x) => x === t).length;
      if (inHead || inBody) matched++;
      score += idf * (inHead * 3 + Math.min(inBody, 6) / (1 + d.body.length / 400));
    }
    if (!matched) continue;
    score *= matched / terms.length + 0.5;
    if (/step by step|how to|how do/i.test(d.c.heading) && /\bhow\b|\bsteps?\b|\blodge\b/i.test(query)) score *= 1.4;
    hits.push({ ...d.c, score: Math.round(score * 100) / 100, snippet: snippet(d.c.text, raw) });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

function snippet(text: string, words: string[]): string {
  const flat = plain(text.replace(/^#+\s+.*$/gm, "").replace(/\|/g, " ").replace(/\s+/g, " "));
  const lower = flat.toLowerCase();
  const at = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - 60);
  return `${start ? "…" : ""}${flat.slice(start, start + 200).trim()}${start + 200 < flat.length ? "…" : ""}`;
}
