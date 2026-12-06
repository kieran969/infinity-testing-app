/**
 * Guides content (fault codes, commissioning guides, stop-work decision trees, brand support contacts).
 * Researched separately into /workspace/infinity-content and uploaded to the server (never in git).
 * Pure functions: the server and the phone (offline) parse and search the same files.
 */
export type ContentFile = { name: string; body: string };

export type Link = { title: string; url: string };
export type SupportContact = {
  brand: string; phone: string; hours: string; timezone: string; email: string; portal: string; source: string; verified: boolean; notes: string;
  /** Perth-time hours as researched (used when the app can't convert the hours itself). */
  perth?: string; phoneOther?: string; categories?: string[];
  /** Shown as a tap-to-call number. Unverified numbers are listed separately with a "check" badge and no tap-to-call. */
  show?: boolean;
};
export type FaultEntry = {
  brand: string; model: string; code: string; title: string; meaning: string; steps: string[]; safety: string; warranty: boolean; source: string; file: string;
  cause?: string; warrantyText?: string; fixSource?: string; ref?: string; sources?: Link[]; warrantyProcess?: string;
};
export type Guide = { id: string; brand: string; title: string; md: string; kind: "commissioning" | "stop-work" | "guide"; file: string };
export type TreeNode = { id: string; text: string; options: { label: string; next: string }[]; outcome?: "stop" | "proceed" | "call" | "info"; guide?: string; actions?: string[]; sources?: Link[] };
export type DecisionTree = { id: string; title: string; start: string; nodes: Record<string, TreeNode>; file: string; intro?: string; sources?: Link[] };
export type CommStep = { step: string; detail: string; sources?: Link[] };
export type Commissioning = { id: string; brand: string; models: string; app: string; wa: CommStep[]; waRegion: string; gridCode: string; brandSteps: CommStep[]; toConfirm: string[]; sources: Link[]; disclaimer: string; file: string };
/** A model Infinity buys (models.json): manual links, how well the saved codes cover it, its commissioning page. */
export type ModelEntry = {
  brand: string; model: string; category: string; sku: string; manuals: Link[];
  /** yes = codes/commissioning from this exact manual; partial = some; no = manual link only. */
  coverage: "yes" | "partial" | "no"; commissioning: string; note: string;
};
export type Guides = {
  support: SupportContact[];
  models: ModelEntry[]; faults: FaultEntry[]; guides: Guide[]; trees: DecisionTree[]; files: string[];
  commissioning: Commissioning[];
  /** Leaf action labels for the stop-work trees (stop, photograph, raise_variation, im_stuck, ...). */
  actions: Record<string, string>;
  disclaimer: string;
};

const s = (v: unknown): string => (v == null ? "" : typeof v === "string" ? v.trim() : Array.isArray(v) ? v.map(s).filter(Boolean).join("; ") : typeof v === "object" ? "" : String(v).trim());
const pick = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (o[k] != null && s(o[k])) return s(o[k]);
  return "";
};
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Record<string, unknown>[]) : []);
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

function listOf(json: unknown, ...keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(json)) return arr(json);
  if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    for (const k of keys) if (Array.isArray(o[k])) return arr(o[k]);
  }
  return [];
}

function steps(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" && x ? pick(x as Record<string, unknown>, "text", "step", "action", "title") : s(x))).filter(Boolean);
  const t = s(v);
  return t ? t.split(/\n+/).map((l: string) => l.replace(/^\s*(\d+[.)]|[-*])\s*/, "").trim()).filter(Boolean) : [];
}

function supportFrom(json: unknown, file: string): SupportContact[] {
  return listOf(json, "contacts", "brands", "support", "items").map((o) => {
    const verified = o.verified === true || /^(yes|true|verified)$/i.test(s(o.verified)) || /^verified$/i.test(s(o.status));
    const show = o.show_in_app == null ? verified : o.show_in_app === true;
    const eop = pick(o, "email_or_portal");
    const email = pick(o, "email", "support_email") || eop.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0] || "";
    return {
      perth: pick(o, "hours_perth"),
      phoneOther: pick(o, "phone_other"),
      categories: Array.isArray(o.categories) ? o.categories.map(s).filter(Boolean) : [],
      show,
      brand: pick(o, "brand", "manufacturer", "name"),
      phone: pick(o, "phone_tech", "phone", "au_tech_support_phone", "tech_support_phone", "support_phone", "au_phone", "telephone"),
      hours: pick(o, "hours", "support_hours", "hours_text", "opening_hours"),
      timezone: pick(o, "timezone", "tz", "hours_timezone", "time_zone"),
      email,
      portal: pick(o, "portal", "url", "website", "support_url", "portal_url") || eop.split(/;\s*/).filter((x: string) => x && !x.includes("@")).join("; "),
      source: pick(o, "source", "source_url", "sources") || file,
      verified,
      notes: pick(o, "notes", "note", "comment"),
    };
  }).filter((c) => c.brand);
}

const links = (v: unknown): Link[] => arr(v).map((x) => ({ title: pick(x, "title", "name") || pick(x, "url"), url: pick(x, "url", "href") })).filter((l) => /^https?:\/\//.test(l.url));

function faultsFrom(json: unknown, file: string, brandHint: string): FaultEntry[] {
  const brands = json && typeof json === "object" && !Array.isArray(json) ? arr((json as Record<string, unknown>).brands) : [];
  if (brands.length && brands.some((b) => Array.isArray(b.codes))) {
    const notWarranty = /^\s*usually not|^\s*not\b|^\s*no\b/i;
    return brands.flatMap((b) => {
      const sources = links(b.sources);
      return arr(b.codes).filter((c) => pick(c, "code")).map((c) => {
        const warrantyText = pick(c, "warranty_claim", "warranty");
        return {
          brand: pick(b, "brand"), model: pick(b, "models_covered", "models"), code: pick(c, "code"), title: pick(c, "name", "title"), meaning: pick(c, "meaning"),
          cause: pick(c, "likely_cause", "cause"), steps: steps(c.onsite_fix ?? c.steps), safety: pick(c, "safety"), warranty: !!warrantyText && !notWarranty.test(warrantyText),
          warrantyText, fixSource: pick(c, "fix_source"), ref: pick(c, "source_ref"), source: pick(c, "source_url") || sources[0]?.url || "", sources, warrantyProcess: pick(b, "warranty_process"), file,
        } satisfies FaultEntry;
      });
    });
  }
  const top = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const brand0 = pick(top, "brand", "manufacturer") || brandHint;
  const model0 = pick(top, "model", "models", "series");
  const list = listOf(json, "faults", "codes", "fault_codes", "errors", "items", "entries");
  return list
    .filter((o) => pick(o, "code", "error_code", "fault_code", "id"))
    .map((o) => ({
      brand: pick(o, "brand", "manufacturer") || brand0,
      model: pick(o, "model", "models", "series", "applies_to") || model0,
      code: pick(o, "code", "error_code", "fault_code", "id"),
      title: pick(o, "title", "name", "message", "display", "description"),
      meaning: pick(o, "meaning", "cause", "causes", "description", "explanation", "summary"),
      steps: steps(o.steps ?? o.actions ?? o.fix ?? o.resolution ?? o.troubleshooting ?? o.checks),
      safety: pick(o, "safety", "warning", "hazard", "stop_work"),
      warranty: o.warranty === true || /^(yes|true|likely)$/i.test(s(o.warranty ?? o.warranty_likely)),
      source: pick(o, "source", "source_url", "reference") || pick(top, "source", "source_url"),
      file,
    }));
}

function nestedTree(t: Record<string, unknown>, file: string, i: number): DecisionTree {
  const title = pick(t, "title", "name") || `Guide ${i + 1}`;
  const nodes: Record<string, TreeNode> = {};
  let n = 0;
  const walk = (node: Record<string, unknown>): string => {
    const id = pick(node, "id") || `leaf${++n}`;
    if (pick(node, "type") === "leaf" || (node.yes == null && node.no == null)) {
      const actions = Array.isArray(node.actions) ? node.actions.map(s).filter(Boolean) : [];
      const outcome = actions.includes("stop") ? "stop" : actions.includes("continue") && actions.length === 1 ? "proceed" : actions.includes("im_stuck") || actions.includes("rebook") ? "call" : "info";
      nodes[id] = { id, text: pick(node, "instructions", "text"), options: [], outcome, actions, sources: links(node.sources) };
    } else {
      const options: TreeNode["options"] = [];
      nodes[id] = { id, text: pick(node, "question", "text"), options };
      if (node.yes && typeof node.yes === "object") options.push({ label: "Yes", next: walk(node.yes as Record<string, unknown>) });
      if (node.no && typeof node.no === "object") options.push({ label: "No", next: walk(node.no as Record<string, unknown>) });
    }
    return id;
  };
  const start = walk(t.root as Record<string, unknown>);
  return { id: pick(t, "id") || slug(title), title, start, nodes, file, intro: pick(t, "intro"), sources: links(t.sources) };
}

function commissioningFrom(json: Record<string, unknown>, file: string): Commissioning {
  const wa = (json.wa_requirements || {}) as Record<string, unknown>;
  const st = (v: unknown): CommStep[] => arr(v).map((x) => ({ step: pick(x, "step", "title"), detail: pick(x, "detail", "text"), sources: links(x.sources) })).filter((x) => x.step || x.detail);
  const meta = (json.meta || {}) as Record<string, unknown>;
  const brand = pick(json, "brand");
  return {
    id: pick(json, "slug") || slug(brand), brand, models: pick(json, "models"), app: pick(json, "app"), wa: st(wa.steps), waRegion: pick(wa, "region"), gridCode: pick(wa, "grid_code"),
    brandSteps: st(json.brand_steps), toConfirm: Array.isArray(json.to_confirm) ? json.to_confirm.map(s).filter(Boolean) : [], sources: links(json.brand_sources), disclaimer: pick(meta, "disclaimer"), file,
  };
}

function treesFrom(json: unknown, file: string): DecisionTree[] {
  const list = listOf(json, "trees", "guides", "decision_trees", "items");
  if (list.some((t) => t.root && typeof t.root === "object")) return list.filter((t) => t.root && typeof t.root === "object").map((t, i) => nestedTree(t, file, i)).filter((t) => t.nodes[t.start]);
  return list.map((t, i) => {
    const title = pick(t, "title", "name", "hazard") || `Guide ${i + 1}`;
    const nodes: Record<string, TreeNode> = {};
    const raw = Array.isArray(t.nodes) ? arr(t.nodes) : t.nodes && typeof t.nodes === "object" ? Object.entries(t.nodes as Record<string, unknown>).map(([id, n]) => ({ id, ...(n as Record<string, unknown>) })) : arr(t.steps);
    raw.forEach((n, j) => {
      const id = pick(n, "id", "key") || `n${j + 1}`;
      const options = arr(n.options ?? n.answers ?? n.choices).map((o) => ({ label: pick(o, "label", "text", "answer"), next: pick(o, "next", "goto", "to") })).filter((o) => o.label);
      if (!options.length) {
        if (n.yes != null) options.push({ label: "Yes", next: s(n.yes) });
        if (n.no != null) options.push({ label: "No", next: s(n.no) });
      }
      const outcomeRaw = pick(n, "outcome", "result", "type").toLowerCase();
      const outcome = /stop/.test(outcomeRaw) ? "stop" : /proceed|safe|continue/.test(outcomeRaw) ? "proceed" : /call|escalat/.test(outcomeRaw) ? "call" : options.length ? undefined : "info";
      nodes[id] = { id, text: pick(n, "text", "question", "q", "prompt", "message", "title"), options, outcome, guide: pick(n, "guide", "action", "detail") || undefined };
    });
    const start = pick(t, "start", "root", "first") || Object.keys(nodes)[0] || "";
    return { id: pick(t, "id") || slug(title), title, start, nodes, file };
  }).filter((t) => t.start && t.nodes[t.start]);
}

function guidesFrom(json: unknown, file: string, kind: Guide["kind"]): Guide[] {
  return listOf(json, "guides", "brands", "items", "procedures").map((o, i) => {
    const brand = pick(o, "brand", "manufacturer");
    const title = pick(o, "title", "name", "model") || `${brand} ${kind}`.trim() || `Guide ${i + 1}`;
    const st = steps(o.steps ?? o.procedure ?? o.checklist);
    const md = pick(o, "md", "markdown", "body", "content") || (st.length ? st.map((x, k) => `${k + 1}. ${x}`).join("\n") : "");
    const extra = [pick(o, "notes"), pick(o, "source", "source_url") ? `Source: ${pick(o, "source", "source_url")}` : ""].filter(Boolean).join("\n\n");
    return { id: slug(`${kind}-${brand}-${title}`), brand, title, md: [md, extra].filter(Boolean).join("\n\n"), kind, file };
  }).filter((g) => g.md);
}

const MODEL_KEEP = ["brand", "model", "category", "supplier_sku", "manuals", "fault_codes", "commissioning_page", "note"];
const isModelsFile = (name: string) => /(^|\/)models?\.json$/i.test(name);

/** The phones only need what a tech uses (model, manuals, coverage): purchase quantities, dates and suppliers stay on the server. */
export function slimContentFile(f: ContentFile): ContentFile {
  if (!isModelsFile(f.name)) return f;
  try {
    const j = JSON.parse(f.body) as { meta?: Record<string, unknown>; models?: Record<string, unknown>[] };
    const models = (j.models || []).map((m) => Object.fromEntries(MODEL_KEEP.filter((k) => k in m).map((k) => [k, m[k]])));
    return { name: f.name, body: JSON.stringify({ meta: { coverage_key: j.meta?.coverage_key }, models }) };
  } catch {
    return f;
  }
}

function modelsFrom(json: unknown): ModelEntry[] {
  return listOf(json, "models").map((o) => {
    const cov = pick(o, "fault_codes", "coverage").toLowerCase();
    const comm = pick(o, "commissioning_page").split("/").pop()?.replace(/\.(json|md)$/, "") || "";
    return {
      brand: pick(o, "brand"), model: pick(o, "model"), category: pick(o, "category") || "other", sku: pick(o, "supplier_sku", "sku"),
      manuals: links(o.manuals), coverage: (cov === "yes" || cov === "partial" ? cov : "no") as ModelEntry["coverage"], commissioning: comm, note: pick(o, "note"),
    };
  }).filter((m) => m.brand && m.model);
}

const brandKey = (b: string) => b.toLowerCase().replace(/[^a-z0-9]/g, "");
const CATEGORY_LABEL: Record<string, string> = { inverter: "Inverter", battery: "Battery", ev_charger: "EV charger", optimiser: "Optimiser" };
export const categoryLabel = (c: string) => CATEGORY_LABEL[c] || c.replace(/_/g, " ");

/** Saved fault codes for a model (indexes into g.faults): its brand's group, or the EV-charger group for a charger. */
export function faultsForModel(g: Guides, m: ModelEntry): number[] {
  if (m.coverage === "no") return [];
  const b = brandKey(m.brand);
  const ev = m.category === "ev_charger";
  return g.faults
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => {
      const fb = brandKey(f.brand);
      const evGroup = /^evcharger/.test(fb);
      if (ev) return evGroup && fb.includes(b);
      return !evGroup && fb.startsWith(b);
    })
    .map(({ i }) => i);
}

/** Models named in free text (a tech's message, a job description): "SAJ H2-5K-S2", "KH9.9", "E5KS-D22". */
export function modelsIn(g: Guides, text: string, limit = 3): ModelEntry[] {
  const T = text.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (T.length < 4) return [];
  const scored = (g.models || []).map((m) => {
    const cands = [m.sku, m.model.split(/[\s(]/)[0]].map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, "")).filter((c) => c.length >= 4 && /\d/.test(c));
    let n = 0;
    for (const c of cands) for (let k = c.length; k >= Math.min(5, c.length); k--) if (T.includes(c.slice(0, k))) { n = Math.max(n, k); break; }
    if (n && T.includes(brandKey(m.brand))) n += 2;
    return { m, n };
  });
  return scored.filter((x) => x.n >= 5).sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.m);
}

export function parseGuides(files: ContentFile[]): Guides {
  const out: Guides = { support: [], models: [], faults: [], guides: [], trees: [], files: files.map((f) => f.name), commissioning: [], actions: {}, disclaimer: "" };
  const jsonNames = new Set(files.filter((f) => f.name.endsWith(".json")).map((f) => f.name.replace(/\.json$/, "")));
  for (const f of files) {
    const name = f.name.toLowerCase();
    const base = name.split("/").pop() || name;
    const brandHint = name.includes("/") && /fault|code|error/.test(name) ? base.replace(/\.(json|md)$/, "").replace(/[-_]/g, " ") : "";
    // A readable .md twin of a .json file is the same content: skip it.
    if (name.endsWith(".md") && jsonNames.has(f.name.replace(/\.md$/, ""))) continue;
    if (name.endsWith(".md")) {
      const kind: Guide["kind"] = /commission/.test(name) ? "commissioning" : /stop.?work|hazard/.test(name) ? "stop-work" : "guide";
      const title = f.body.match(/^#\s+(.+)$/m)?.[1]?.trim() || base.replace(/\.md$/, "").replace(/[-_]/g, " ");
      const brand = kind === "commissioning" ? (title.match(/^([A-Z][\w-]+)/)?.[1] || "") : "";
      out.guides.push({ id: slug(`${kind}-${name}`), brand, title, md: f.body, kind, file: f.name });
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(f.body);
    } catch {
      continue;
    }
    const meta = json && typeof json === "object" && !Array.isArray(json) ? ((json as Record<string, unknown>).meta as Record<string, unknown> | undefined) : undefined;
    if (meta && !out.disclaimer) out.disclaimer = pick(meta, "disclaimer");
    if (meta?.actions && typeof meta.actions === "object") for (const [k, v] of Object.entries(meta.actions as Record<string, unknown>)) out.actions[k] = s(v);
    if (json && typeof json === "object" && !Array.isArray(json) && ((json as Record<string, unknown>).brand_steps || (json as Record<string, unknown>).wa_requirements)) {
      const c = commissioningFrom(json as Record<string, unknown>, f.name);
      out.commissioning.push(c);
      out.guides.push({ id: `commissioning-${c.id}`, brand: c.brand, title: `${c.brand} commissioning`, kind: "commissioning", file: f.name, md: [c.models, c.app, ...c.brandSteps.map((x) => `${x.step}: ${x.detail}`), ...c.wa.map((x) => `${x.step}: ${x.detail}`)].filter(Boolean).join("\n") });
      continue;
    }
    if (isModelsFile(name) || (json && typeof json === "object" && Array.isArray((json as Record<string, unknown>).models))) {
      out.models.push(...modelsFrom(json));
      continue;
    }
    if (/support|contact/.test(name)) out.support.push(...supportFrom(json, f.name));
    else if (/stop.?work|hazard|decision|tree/.test(name)) {
      const trees = treesFrom(json, f.name);
      out.trees.push(...trees);
      if (!trees.length) out.guides.push(...guidesFrom(json, f.name, "stop-work"));
    } else if (/commission/.test(name)) out.guides.push(...guidesFrom(json, f.name, "commissioning"));
    else if (/fault|code|error/.test(name)) out.faults.push(...faultsFrom(json, f.name, brandHint));
    else {
      // Unknown file: take whatever shape it has.
      out.faults.push(...faultsFrom(json, f.name, brandHint));
      out.support.push(...supportFrom(json, f.name).filter((c) => c.phone));
    }
  }
  out.support.sort((a, b) => a.brand.localeCompare(b.brand));
  out.commissioning.sort((a, b) => a.brand.localeCompare(b.brand));
  return out;
}

/** "IE 013" → "ie13", "F-18" → "f18": codes compare without punctuation or leading zeros. */
export const normCode = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/\d+/g, (d) => String(Number(d)));

/** Every code an entry covers: "F06/F07", "F12-F15", "IE 025/026", "41-45, 47". */
export function codeVariants(code: string): Set<string> {
  const out = new Set<string>();
  const prefix = code.match(/^\s*([A-Za-z]+)\s*-?\s*\d/)?.[1] || "";
  for (const raw of code.split(/\s*[/,]\s*/)) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^([A-Za-z]*)\s*(\d+)\s*[-–]\s*([A-Za-z]*)\s*(\d+)$/);
    if (range) {
      const p = range[1] || prefix;
      const a = Number(range[2]);
      const b = Number(range[4]);
      if (b >= a && b - a <= 60) for (let n = a; n <= b; n++) out.add(normCode(`${p}${n}`));
      continue;
    }
    out.add(normCode(/^\d+$/.test(part) && prefix ? `${prefix}${part}` : part));
  }
  return out;
}

const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9.+-]+/g, " ").split(" ").filter((w) => w.length > 1);

export type GuideHit = { type: "fault" | "guide" | "tree" | "support" | "model"; title: string; brand: string; snippet: string; score: number; ref: string };

/** Offline-friendly search over every guide: exact codes ("F23", "E-102") weigh most, then brand, then words. */
export function searchGuides(g: Guides, query: string, limit = 12): GuideHit[] {
  const q = words(query);
  if (!q.length) return [];
  const codes = q.filter((w) => /\d/.test(w));
  // "IE 013", "F 18": a short letter prefix followed by a number is one code.
  q.forEach((w, i) => {
    if (/^[a-z]{1,3}$/.test(w) && /^\d+$/.test(q[i + 1] || "")) codes.push(`${w}${q[i + 1]}`);
  });
  const score = (hay: string, brand: string, code = "") => {
    const h = ` ${words(hay).join(" ")} `;
    let n = 0;
    for (const w of q) if (h.includes(` ${w} `)) n += 2;
    else if (w.length > 3 && h.includes(w)) n += 1;
    if (code) {
      const v = codeVariants(code);
      for (const c of codes) if (v.has(normCode(c))) n += 8;
    }
    if (brand && q.includes(brand.toLowerCase().split(/\s+/)[0])) n += 3;
    return n;
  };
  const hits: GuideHit[] = [];
  g.faults.forEach((f, i) => hits.push({ type: "fault", title: `${f.brand} ${f.code}${f.title ? `: ${f.title}` : ""}`, brand: f.brand, snippet: f.meaning || f.steps[0] || "", score: score(`${f.brand} ${f.model} ${f.code} ${f.title} ${f.meaning} ${f.steps.join(" ")}`, f.brand, f.code), ref: `fault:${i}` }));
  g.guides.forEach((x) => hits.push({ type: "guide", title: x.title, brand: x.brand, snippet: x.md.replace(/[#*_`>]/g, "").slice(0, 160), score: score(`${x.brand} ${x.title} ${x.md}`, x.brand), ref: `guide:${x.id}` }));
  g.trees.forEach((t) => hits.push({ type: "tree", title: t.title, brand: "", snippet: t.nodes[t.start]?.text || "", score: score(`${t.title} ${Object.values(t.nodes).map((n) => n.text).join(" ")}`, ""), ref: `tree:${t.id}` }));
  (g.models || []).forEach((m, i) => hits.push({ type: "model", title: `${m.brand} ${m.model}`, brand: m.brand, snippet: `${categoryLabel(m.category)} · ${m.manuals.length} manual(s) · codes: ${m.coverage}`, score: score(`${m.brand} ${m.model} ${m.sku} ${categoryLabel(m.category)} manual`, m.brand) * 0.9, ref: `model:${i}` }));
  g.support.forEach((c) => hits.push({ type: "support", title: `${c.brand} support`, brand: c.brand, snippet: c.phone, score: score(`${c.brand} support phone`, c.brand) * 0.5, ref: `support:${c.brand}` }));
  return hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------- support hours in Perth time ----------
const ABBR: Record<string, string> = {
  AEST: "Australia/Brisbane", AEDT: "+11:00", ACST: "Australia/Darwin", ACDT: "+10:30", AWST: "Australia/Perth", NZST: "+12:00", NZDT: "+13:00",
  QLD: "Australia/Brisbane", BRISBANE: "Australia/Brisbane", SYDNEY: "Australia/Sydney", MELBOURNE: "Australia/Melbourne", NSW: "Australia/Sydney", VIC: "Australia/Melbourne",
  ADELAIDE: "Australia/Adelaide", SA: "Australia/Adelaide", PERTH: "Australia/Perth", WA: "Australia/Perth", AET: "Australia/Sydney", ACT: "Australia/Sydney", UTC: "+00:00", GMT: "+00:00",
};

function offsetMinutes(zone: string, at: Date): number | null {
  const fixed = zone.match(/^([+-])(\d{2}):(\d{2})$/);
  if (fixed) return (fixed[1] === "-" ? -1 : 1) * (Number(fixed[2]) * 60 + Number(fixed[3]));
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"));
    return Math.round((asUtc - at.getTime()) / 60000);
  } catch {
    return null;
  }
}

/** "AEST/AEDT", "Sydney time", "Australia/Melbourne", "+10:00" → an IANA zone or fixed offset. "AEST/AEDT" follows Sydney DST. */
export function zoneOf(text: string): string | null {
  const iana = text.match(/\b(Australia|Pacific|Asia|Europe|America)\/[A-Za-z_]+\b/);
  if (iana) return iana[0];
  const off = text.match(/(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?\b/);
  if (/\bAEST\s*\/\s*AEDT\b|\bAEDT\s*\/\s*AEST\b|\bAET\b/i.test(text)) return "Australia/Sydney";
  if (/\bACST\s*\/\s*ACDT\b/i.test(text)) return "Australia/Adelaide";
  for (const w of text.toUpperCase().match(/[A-Z]{2,}/g) || []) if (ABBR[w]) return ABBR[w];
  if (off && /UTC|GMT/i.test(text)) return `${off[1]}${off[2].padStart(2, "0")}:${off[3] || "00"}`;
  return null;
}

const TIME = /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/i;
function toMin(m: RegExpMatchArray, fallbackPm: boolean): number {
  let h = Number(m[1]) % 24;
  const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (!ap && fallbackPm && h < 8) h += 12;
  return h * 60 + Number(m[2] || 0);
}
const fmt = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
};

/** "8:30am-5pm AEST/AEDT Mon-Fri" → "6:30am-3pm Perth (Mon-Fri)" (depends on the date for DST). Null when it can't tell. */
export function hoursInPerth(hours: string, timezone = "", at = new Date()): string | null {
  if (!hours) return null;
  if (/24\s*\/\s*7|24 hours|24hrs/i.test(hours)) return "24/7";
  const zone = zoneOf(`${timezone} ${hours}`);
  if (!zone) return null;
  const from = offsetMinutes(zone, at);
  const perth = offsetMinutes("Australia/Perth", at);
  if (from == null || perth == null) return null;
  const shift = perth - from;
  const ranges = [...hours.matchAll(/(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s*(?:-|–|—|to)\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)/gi)];
  if (!ranges.length) return null;
  const days = hours.match(/\b(mon(?:day)?|tue|wed|thu|fri(?:day)?|sat(?:urday)?|sun(?:day)?|weekdays|business days)\b[^,;0-9]*?(?:-|–|to)?\s*(mon|tue|wed|thu|fri(?:day)?|sat(?:urday)?|sun(?:day)?)?/i)?.[0]?.trim();
  const out = ranges.map((r) => {
    const a = r[1].match(TIME)!;
    const b = r[2].match(TIME)!;
    return `${fmt(toMin(a, false) + shift)}-${fmt(toMin(b, true) + shift)}`;
  });
  return `${out.join(", ")} Perth${days ? ` (${days})` : ""}${shift === 0 ? "" : ""}`;
}

export function telHref(phone: string): string {
  const first = dialNumbers(phone)[0];
  return first ? first.tel : "";
}

/** Phone numbers inside a researched phone field ("1800 ACME AU (= 1800 000 222) / +61 2 5550 1234"). */
export function dialNumbers(phone: string): { display: string; tel: string }[] {
  const out: { display: string; tel: string }[] = [];
  for (const m of phone.matchAll(/\+?\(?\d[\d\s()-]{6,}\d/g)) {
    let d = m[0].replace(/[^\d+]/g, "");
    const digits = d.replace(/\D/g, "");
    if (digits.length < 6 || digits.length > 13) continue;
    if (/^\+610/.test(d)) d = `+61${d.slice(4)}`; // "+61 0432 ..." written with the trunk 0
    if (/^\+61(1[38]00|13)/.test(d)) d = d.replace(/^\+61/, ""); // 1300/1800/13 numbers only dial domestically
    if (out.some((o) => o.tel === `tel:${d}`)) continue;
    out.push({ display: m[0].trim(), tel: `tel:${d}` });
  }
  return out;
}

/** Support hours for the phone screen: the app's own conversion, else the researched Perth note. */
export function supportHours(c: SupportContact, at = new Date()): { perth: string; raw: string; sure: boolean } {
  const conv = c.hours ? hoursInPerth(c.hours, c.timezone, at) : null;
  const researched = (c.perth || "").trim();
  if (researched && !/^check\b/i.test(researched)) return { perth: researched, raw: c.hours, sure: true };
  if (conv && !researched) return { perth: conv, raw: c.hours, sure: true };
  return { perth: researched.replace(/^check\s*/i, "").replace(/^\((.*)\)$/, "$1"), raw: /^(check|not stated)/i.test(c.hours) ? "" : c.hours, sure: false };
}

/** Office settings applied to researched text: the customer no-show wait time. */
export function withSettings(text: string, set: { noShowWaitMin?: number } | null | undefined): string {
  if (!text || set?.noShowWaitMin == null) return text;
  const n = set.noShowWaitMin;
  return text
    .replace(/\s*\(The 15-minute wait is a suggestion[^)]*\)/i, "")
    .replace(/\b15([- ])minutes?\b/gi, (_m, sep: string) => (sep === "-" ? `${n}-minute` : `${n} minutes`));
}

/** True for the commissioning step that sets the export limit (shown with the office's wording). */
export const isExportStep = (step: string) => /export/i.test(step) && /limit/i.test(step);
