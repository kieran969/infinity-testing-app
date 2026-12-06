import { readEnv } from "@/lib/env";
import { serviceMode } from "@/lib/mode";
import { meterProblem, nmiProblem, parseMeter, parseNmi } from "@/lib/parse/site-ids";
import { downloadAttachment } from "@/lib/servicem8/client";
import { MOCK_DOC_LINES } from "@/lib/servicem8/mock-data";
import type { AttachmentRecord } from "@/lib/servicem8/types";

/**
 * Western Power / Synergy preliminary approval (embedded generation) and the site ids (NMI, meter number)
 * for the job brief and commissioning. Read-only from ServiceM8: attachment names + contents, description, notes,
 * custom fields and the Signed Proposal. Contents are read once per attachment (AI transcription of the relevant lines,
 * then the same deterministic parser as the notes) and cached in the Durable Object by attachment id.
 */

import { DEFAULT_EXPORT_KW, NO_PRELIM_TEXT } from "./types";
export { DEFAULT_EXPORT_KW, NO_PRELIM_TEXT };

export type Src = { text: string; source: string; attachmentId?: string };
export type DocRead = { kind: "prelim" | "proposal" | "bill" | "other"; lines: string[]; error?: string };
export type PrelimInfo = {
  found: boolean;
  /** Where it was found (attachment name, "job note", "job description"). */
  source: string;
  attachmentId?: string;
  fileKind?: "pdf" | "image" | "email" | "other";
  /** Found by name but the contents couldn't be read (no AI key / unreadable). */
  unread?: boolean;
  /** What to set at commissioning. */
  exportKw: number | null;
  /** Approved Export Limit (enabled later through metering / remote control). */
  approvedExportKw: number | null;
  /** "Locally applied export limit at installation" when the approval states one. */
  installExportKw: number | null;
  zeroExport: boolean;
  /** Approved inverter capacity (kVA / kW). */
  inverterKw: number | null;
  pvKw: number | null;
  batteryKwh: number | null;
  batteryModules?: number | null;
  phases: string | null;
  ref: string | null;
  date: string | null;
  expires: string | null;
  conditions: string[];
  quotes: string[];
  installed: { inverterKw: number | null; batteryKwh: number | null; source: string; pvKw?: number | null; batteryUsableKwh?: number | null; batteryHow?: string; batteryUnsure?: boolean; batteryModules?: number | null };
  mismatches: string[];
  /** Neutral "check on site" notes (e.g. battery module count unknown). */
  notes?: string[];
};
export type IdValue = { value: string; source: string; excerpt: string };
export type SiteIdsInfo = {
  nmi: IdValue | null;
  nmiAll: IdValue[];
  nmiProblem: string | null;
  meter: IdValue | null;
  meterAll: IdValue[];
  meterProblem: string | null;
  confirmed: MeterConfirm | null;
  warnings: string[];
};
export type MeterConfirm = { meter: string; nmi: string; photoId: string | null; by: string; at: string; writeback: string };

export const PRELIM_NAME = /prelim|preliminary|\bapproval\b|approved|western ?power|synergy|\beg\b|embedded ?gen|\bder\b(?! ?application form)/i;
const PROPOSAL_NAME = /signed proposal|proposal|quote/i;
const PRELIM_TEXT = /preliminary approval|embedded generation application|approval to connect embedded generation|EGA tracking code|(western power|synergy)[\s\S]{0,400}(preliminary|approv|embedded generation)|(preliminary|embedded generation)[\s\S]{0,400}(western power|synergy)/i;
const kw = (s: string) => Number(s.replace(",", "."));

export function fileKind(a: Pick<AttachmentRecord, "name" | "fileType" | "kind">): PrelimInfo["fileKind"] {
  if (a.kind === "pdf") return "pdf";
  if (a.kind === "image") return "image";
  if (/\.?(eml|msg|txt|html?)$/i.test(a.fileType) || /\.(eml|msg|txt|html?)$/i.test(a.name)) return "email";
  return "other";
}
/** Electricity bills (Synergy) carry the NMI and meter number, not an approval. */
export const BILL_NAME = /\bbill\b|synergybill|invoice|statement/i;
export const isBillName = (n: string) => BILL_NAME.test(n);
export const isPrelimName = (n: string) => PRELIM_NAME.test(n) && !PROPOSAL_NAME.test(n) && !BILL_NAME.test(n);
export const looksLikeBill = (t: string) => /tax invoice|your bill|amount due|supply period|usage summary/i.test(t) && !/preliminary approval/i.test(t);
export const isProposalName = (n: string) => PROPOSAL_NAME.test(n);
export const looksLikePrelim = (t: string) => PRELIM_TEXT.test(t) && !looksLikeBill(t);

/**
 * Approval facts from plain text. Western Power's "Embedded Generation Application: Preliminary Approval" email (often
 * printed to PDF) has: "EGA tracking code: EG-…", "Approval expires on: dd/mm/yyyy", "Energy Source: PV kW x",
 * "Emergency solar management solution: Cloud|None", "Total inverter kVA: x", inverter lines "… : x kVA : 1ph : …",
 * battery lines "… : external : x kWh : Quantity n", "limit total export to maximum x kW" (the Approved Export Limit,
 * enabled later) and "Export limit at installation … set … a locally applied export limit of x kW" (what to set now).
 */
export function parsePrelim(text: string) {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const flat = text.replace(/\s+/g, " ");
  const quotes: string[] = [];
  const quote = (needle: string) => {
    const l = lines.find((x) => x.includes(needle)) || needle;
    if (!quotes.includes(l)) quotes.push(l.slice(0, 200));
  };
  const grab = (re: RegExp, src: "lines" | "flat" = "lines") => {
    if (src === "flat") {
      const m = flat.match(re);
      if (m) quote(m[0].slice(0, 60));
      return m;
    }
    for (const l of lines) {
      const m = l.match(re);
      if (m) return (quotes.includes(l) || quotes.push(l.slice(0, 200)), m);
    }
    return null;
  };
  const zero = !!grab(/\b(zero|nil|no)[ -]export\b|export (?:limit(?:ed)?|capacity)\s*(?:of|:|=|to)?\s*0(?:\.0+)?\s*kw/i);
  const install = grab(/locally applied export limit of\s*(\d+(?:[.,]\d+)?)\s*kw/i, "flat");
  const ael = grab(/limit (?:the )?total export to (?:a )?maximum(?: of)?\s*(\d+(?:[.,]\d+)?)\s*kw/i, "flat") || grab(/approved export limit(?: \(AEL\))?\s*(?:of|:|=|is)?\s*(\d+(?:[.,]\d+)?)\s*kw/i, "flat");
  const generic = zero || install || ael ? null : grab(/export(?:\s+(?:limit(?:ed)?|limitation|capacity|approved))?(?:\s+(?:of|to))?[^\d\n]{0,30}?(\d+(?:[.,]\d+)?)\s*kw\b/i) || grab(/(\d+(?:[.,]\d+)?)\s*kw\s+(?:export|max(?:imum)? export)/i);
  const inv = grab(/total inverter (?:kva|capacity)\s*:?\s*(\d+(?:[.,]\d+)?)/i) || grab(/(?:inverter|generat(?:ing|ion)|system|approved|EG)\s*(?:nameplate\s*)?(?:capacity|rating|size)[^\d\n]{0,25}?(\d+(?:[.,]\d+)?)\s*(?:kw|kva)\b/i);
  const pv = grab(/energy source:?\s*pv\s*kw\s*:?\s*(\d+(?:[.,]\d+)?)/i);
  let batteryKwh: number | null = null;
  let batteryModules: number | null = 0;
  for (const l of lines) {
    const m = l.match(/(\d+(?:[.,]\d+)?)\s*kwh\b(?:\s*:\s*quantity\s*(\d+))?/i);
    if (m && /batter|storage|bess|\bbat\b|external/i.test(l + (lines[lines.indexOf(l) - 1] || ""))) {
      batteryKwh = Math.round((batteryKwh || 0) * 1000 + kw(m[1]) * (m[2] ? Number(m[2]) : 1) * 1000) / 1000;
      batteryModules = m[2] && batteryModules != null ? batteryModules + Number(m[2]) : null;
      if (!quotes.includes(l)) quotes.push(l.slice(0, 200));
    }
  }
  const ph = grab(/:\s*([13])\s*ph\b/i) || grab(/\b(single|three|1|3)[ -]?(?:phase|ph)\b/i);
  const ref = grab(/\b(EG-\d{6,})\b/) || grab(/\b(?:tracking code|application|reference|ref|approval|case|enquiry)\s*(?:no\.?|number|#|id)?\s*[:#.-]?\s*([A-Z]{0,4}-?\d[A-Z0-9-]{3,18})\b/i);
  const dt = grab(/^date:?\s*\|?\s*(?:[A-Z][a-z]{2}\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/i) || grab(/\b(?:dated?|issued|approved on|approval date)\b[^\d\n]{0,12}(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4})/i);
  const exp = grab(/approval expires on:?\s*\|?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4})/i);
  const conditions: string[] = [];
  const esm = grab(/emergency solar management(?: solution)?:?\s*\|?\s*([A-Za-z][\w -]{1,30})/i);
  if (esm) conditions.push(/^none\b/i.test(esm[1].trim()) ? "No emergency solar management" : `Emergency solar management: ${esm[1].trim()} (register it in the authorised agent's system)`);
  const cond = (re: RegExp, label: string) => grab(re) && conditions.push(label);
  if (!esm) cond(/emergency backstop|backstop/i, "Emergency backstop (remote disconnect) required");
  cond(/remote(?:ly)?[ -]manage|generation management|remote management/i, "Remote management required");
  cond(/dynamic export|flexible export|\bDOE\b/i, "Dynamic / flexible export");
  if (zero) conditions.push("Zero export");
  cond(/export limit(?:ing)? device|export control|soft limit|hard limit/i, "Export limiting device / control required");
  const load = grab(/battery configuration to cover consumer load:?\s*\|?\s*(\w+)/i);
  if (load && !/^none$/i.test(load[1])) conditions.push(`Battery backup of consumer load: ${load[1]}`);
  const installKw = install ? kw(install[1]) : null;
  const aelKw = ael ? kw(ael[1]) : null;
  return {
    /** What to set at commissioning: the "locally applied export limit at installation" when stated, else the approved figure. */
    exportKw: zero ? 0 : installKw ?? aelKw ?? (generic ? kw(generic[1]) : null),
    /** Approved Export Limit (AEL): enabled later by Western Power; not set at installation when an install limit is given. */
    approvedExportKw: aelKw,
    installExportKw: installKw,
    zeroExport: zero,
    inverterKw: inv ? kw(inv[1]) : null,
    pvKw: pv ? kw(pv[1]) : null,
    batteryKwh,
    /** Battery module count on the approval ("… : 4.500kWh : Quantity 6"), when every battery line states one. */
    batteryModules: batteryKwh != null && batteryModules ? batteryModules : null,
    phases: ph ? (/^(single|1)$/i.test(ph[1]) ? "Single phase" : "Three phase") : null,
    ref: ref ? ref[1].toUpperCase() : null,
    date: dt ? dt[1] : null,
    expires: exp ? exp[1] : null,
    conditions: [...new Set(conditions)],
    quotes,
  };
}

/** Installed capacity from the Signed Proposal / description, to compare with the approval. */
type Installed = PrelimInfo["installed"];
const N = "(\\d+(?:[.,]\\d+)?)";
const n = (x: string) => Number(String(x).replace(",", "."));
const r2 = (x: number) => Math.round(x * 100) / 100;
/** A quantity at the start of a line or after a colon: "4 × …", "4 x …", "Qty 4". */
const QTY_X = /(?:^|[:\s])(\d{1,2})\s*[×xX*]\s+(?=\S)/;

/** Lines with the previous line's heading kept, so "Battery storage\n4 × MODEL · 5.12kWh" stays together. */
function ctxLines(text: string): { line: string; prev: string }[] {
  const ls = text.split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  return ls.map((line, i) => ({ line, prev: ls[i - 1] || "" }));
}

/**
 * Total battery size. Proposals list modules ("4 × BRAND MODEL · 5.12kWh", "Battery module qty: 4", "Qty 4", "4 modules"),
 * sometimes a stated total ("Battery size 20.48 kWh (20.04 kWh usable)", "with 20.48kWh battery storage").
 * Returns unsure=true when a per-module size is found but not how many modules.
 */
export function batteryTotal(text: string): { kwh: number | null; usable: number | null; how: string; unsure: boolean; modules?: number | null } {
  const r = batteryTotalInner(text);
  if (r.kwh == null || r.modules != null) return r;
  // module count for the comparison ("4 × MODEL · 5.12kWh" under a Battery heading, or "module qty: 4")
  const l = ctxLines(text).find((x) => (/batter|storage/i.test(x.line) || /batter|storage/i.test(x.prev)) && new RegExp(`${N}\\s*kwh`, "i").test(x.line) && QTY_X.test(x.line));
  const q = l?.line.match(QTY_X) || text.match(/(?:battery\s*)?module\s*(?:qty|quantity|count)\s*[:=-]?\s*(\d{1,2})\b/i);
  return { ...r, modules: q ? Number(q[1]) : null };
}

function batteryTotalInner(text: string): { kwh: number | null; usable: number | null; how: string; unsure: boolean; modules?: number | null } {
  const flat = text.replace(/\s+/g, " ");
  // 1. A total stated directly.
  const tot =
    flat.match(new RegExp(`battery (?:size|capacity|storage)[^\\d]{0,40}?${N}\\s*kwh(?:\\s*\\(${N}\\s*kwh\\s*usable\\))?`, "i")) ||
    flat.match(new RegExp(`${N}\\s*kwh\\s*\\(${N}\\s*kwh\\s*usable\\)`, "i")) ||
    flat.match(new RegExp(`(?:with|total(?: of)?)\\s*${N}\\s*kwh\\s*(?:of\\s*)?(?:battery|storage)`, "i")) ||
    flat.match(new RegExp(`total (?:battery|storage)[^\\d]{0,30}${N}\\s*kwh`, "i"));
  if (tot) return { kwh: n(tot[1]), usable: tot[2] ? n(tot[2]) : null, how: "total stated", unsure: false };
  const lines = ctxLines(text);
  const isBat = (l: { line: string; prev: string }) => /batter|storage|\bbms\b/i.test(l.line) || (/batter|storage/i.test(l.prev) && !/inverter|panel|solar/i.test(l.line));
  const batLines = lines.filter(isBat).filter((l) => new RegExp(`${N}\\s*kwh`, "i").test(l.line));
  // 2. Quantity × module on the same line.
  for (const l of batLines) {
    const q = l.line.match(QTY_X);
    const m = l.line.match(new RegExp(`${N}\\s*kwh`, "i"));
    if (q && m) return { kwh: r2(Number(q[1]) * n(m[1])), usable: null, how: `${q[1]} × ${n(m[1])} kWh`, unsure: false, modules: Number(q[1]) };
  }
  // 3. Module size + a separate module count.
  const qty =
    flat.match(/(?:battery\s*)?module\s*(?:qty|quantity|count)\s*[:=-]?\s*(\d{1,2})\b/i) ||
    flat.match(/\b(?:qty|quantity)\s*[:=-]?\s*(\d{1,2})\s*(?:x\s*)?(?:battery|modules?)\b/i) ||
    flat.match(/\b(\d{1,2})\s*(?:x\s*)?(?:battery\s*)?modules?\b/i) ||
    flat.match(/batter[^\n]{0,80}?:\s*quantity\s*(\d{1,2})\b/i);
  const first = batLines[0];
  const mod = first?.line.match(new RegExp(`${N}\\s*kwh`, "i"));
  if (mod && qty) return { kwh: r2(Number(qty[1]) * n(mod[1])), usable: null, how: `${qty[1]} × ${n(mod[1])} kWh`, unsure: false, modules: Number(qty[1]) };
  if (!mod) return { kwh: null, usable: null, how: "", unsure: false };
  // 4. One size, no count: a plain "Battery: 13.5 kWh" is a total; a module / stack / tower model is not.
  if (/module|per\b|each|stack|tower|\bhv\b|×|\bx\b/i.test(first.line) || /module|stack|tower/i.test(first.prev)) return { kwh: n(mod[1]), usable: null, how: "module size only", unsure: true };
  return { kwh: n(mod[1]), usable: null, how: "stated", unsure: false };
}

/** Solar array: "17 × 440W" panels, or "7.48 kW DC / solar / PV". */
export function pvTotal(text: string): number | null {
  const m = text.match(/(?:^|[:\s])(\d{1,3})\s*[×xX*]\s*(\d{3})\s*w\b/im) || text.match(/(?:^|[:\s])(\d{1,3})\s*[×xX*]\s+[^\n]{0,60}?\b(\d{3})\s*w\b/im);
  if (m) return r2((Number(m[1]) * Number(m[2])) / 1000);
  const k = text.match(new RegExp(`${N}\\s*kw\\s*(?:dc|\\(stc\\)|solar|pv)\\b`, "i"));
  return k ? n(k[1]) : null;
}

/** Inverter: "1 × BRAND MODEL · 10000W" under an Inverter heading, "Inverter … 10 kW", "10KW … Inverter". */
export function inverterTotal(text: string): number | null {
  for (const l of ctxLines(text)) {
    if (!/inverter/i.test(l.line) && !/^inverter/i.test(l.prev)) continue;
    const w = l.line.match(/(?:^|[:\s])(\d{1,2})\s*[×xX*]\s+[^\n]*?\b(\d{4,5})\s*w\b/i);
    if (w) return r2((Number(w[1]) * Number(w[2])) / 1000);
    const q = l.line.match(QTY_X);
    const k = l.line.match(new RegExp(`inverter[^\\n]{0,80}?${N}\\s*kw\\b`, "i")) || l.line.match(new RegExp(`${N}\\s*kw\\b[^\\n]{0,30}inverter`, "i"));
    if (k) return r2((q && /^\s*\d/.test(l.line) ? Number(q[1]) : 1) * n(k[1]));
  }
  return null;
}

export function installedCapacity(srcs: Src[]): Installed {
  const out: Installed = { inverterKw: null, batteryKwh: null, source: "", pvKw: null, batteryUsableKwh: null, batteryHow: "", batteryUnsure: false };
  let unsureFrom = "";
  for (const s of srcs) {
    if (!s?.text) continue;
    const b = batteryTotal(s.text);
    const inv = inverterTotal(s.text);
    const pv = pvTotal(s.text);
    if (out.batteryKwh == null && b.kwh != null && !b.unsure) {
      Object.assign(out, { batteryKwh: b.kwh, batteryUsableKwh: b.usable, batteryHow: b.how, batteryModules: b.modules ?? null });
      out.source ||= s.source;
    } else if (b.unsure && !unsureFrom) unsureFrom = s.source;
    if (out.inverterKw == null && inv != null) {
      out.inverterKw = inv;
      out.source ||= s.source;
    }
    if (out.pvKw == null && pv != null) out.pvKw = pv;
  }
  if (out.batteryKwh == null && unsureFrom) Object.assign(out, { batteryUnsure: true, source: out.source || unsureFrom });
  return out;
}

/** Only flag when what's going in is BIGGER than approved, beyond a tolerance (nominal vs usable, rounding). */
export function mismatches(p: Pick<PrelimInfo, "inverterKw" | "batteryKwh"> & { pvKw?: number | null; batteryModules?: number | null }, inst: Installed): string[] {
  const out: string[] = [];
  if (p.inverterKw != null && inst.inverterKw != null && inst.inverterKw > p.inverterKw + 0.05)
    out.push(`Inverter: approval says ${p.inverterKw} kW but the ${inst.source} says ${inst.inverterKw} kW.`);
  if (p.batteryKwh != null && inst.batteryKwh != null) {
    const check = inst.batteryUsableKwh ?? inst.batteryKwh;
    // Same number of modules as approved (or fewer) = same battery; the approval often lists usable, the proposal nominal.
    const sameModules = p.batteryModules != null && inst.batteryModules != null && inst.batteryModules <= p.batteryModules;
    if (sameModules) {
      /* ok */
    } else if (check > p.batteryKwh + Math.max(1, p.batteryKwh * 0.1) && p.batteryModules != null && inst.batteryModules != null && p.batteryModules > 1)
      out.push(`Battery: approval is for ${p.batteryModules} battery modules (${p.batteryKwh} kWh) but the ${inst.source} has ${inst.batteryModules} (${inst.batteryKwh} kWh).`);
    else if (check > p.batteryKwh + Math.max(1, p.batteryKwh * 0.1))
      out.push(`Battery: approval says ${p.batteryKwh} kWh but the ${inst.source} says ${inst.batteryHow && inst.batteryHow.includes("×") ? `${inst.batteryHow} = ` : ""}${inst.batteryKwh} kWh${inst.batteryUsableKwh != null ? ` (${inst.batteryUsableKwh} kWh usable)` : ""}.`);
  }
  if (p.pvKw != null && inst.pvKw != null && inst.pvKw > p.pvKw + Math.max(0.5, p.pvKw * 0.1))
    out.push(`Solar: approval says ${p.pvKw} kW of panels but the ${inst.source || "proposal"} says ${inst.pvKw} kW.`);
  return out;
}

/** Neutral notes (not a mismatch): things to check on site. */
export function installedNotes(p: Pick<PrelimInfo, "batteryKwh">, inst: Installed): string[] {
  return inst.batteryUnsure && p.batteryKwh != null ? [`Check the battery size on site: the ${inst.source} lists a module size but not how many modules (approval: ${p.batteryKwh} kWh).`] : [];
}

/** Pick the approval from the sources (approval documents first, then notes and the description). */
export function findPrelim(docs: (Src & { kind: DocRead["kind"]; fileKind?: PrelimInfo["fileKind"]; unread?: boolean })[], texts: Src[], installedFrom: Src[]): PrelimInfo | null {
  const cands: (Src & { fileKind?: PrelimInfo["fileKind"]; unread?: boolean })[] = [
    ...docs.filter((d) => d.kind === "prelim"),
    ...texts.filter((t) => looksLikePrelim(t.text) || /\bprelim(?:inary)? approv/i.test(t.text)),
  ];
  if (!cands.length) return null;
  const installed = installedCapacity(installedFrom);
  for (const c of cands) {
    const p = parsePrelim(c.text);
    if (p.exportKw == null && !p.zeroExport && !p.ref && p.inverterKw == null && !c.unread && c !== cands[cands.length - 1]) continue;
    return { found: true, source: c.source, attachmentId: c.attachmentId, fileKind: c.fileKind, unread: c.unread || undefined, ...p, installed, mismatches: mismatches(p, installed), notes: installedNotes(p, installed) };
  }
  return null;
}

/** NMI + meter number from every source, with agreement and format checks. Order = trust order. */
export function siteIds(srcs: Src[], confirmed: MeterConfirm | null): SiteIdsInfo {
  const nmiAll: IdValue[] = [];
  const meterAll: IdValue[] = [];
  for (const s of srcs) {
    const n = parseNmi(s.text);
    if (n && !nmiAll.some((x) => x.source === s.source)) nmiAll.push({ value: n.value, source: s.source, excerpt: n.excerpt.slice(0, 160) });
    const m = parseMeter(s.text.replace(/\bmeter\s*(?:box|panel|board|reading)\b[^\n]*/gi, ""));
    if (m && !meterAll.some((x) => x.source === s.source)) meterAll.push({ value: m.value, source: s.source, excerpt: m.excerpt.slice(0, 160) });
  }
  const n10 = (v: string) => v.slice(0, 10);
  const warnings: string[] = [];
  const nmi = nmiAll[0] || null;
  const meter = confirmed?.meter ? { value: confirmed.meter, source: "confirmed on site", excerpt: "" } : meterAll[0] || null;
  if (!nmi) warnings.push("No NMI found on the job, the approval or the proposal. Get it from the meter / bill and tell the office.");
  if (!meter) warnings.push("No meter number found. Confirm it on site (type it or photo the meter).");
  const nmiP = nmi ? nmiProblem(nmi.value) : null;
  if (nmiP) warnings.push(`NMI: ${nmiP}`);
  const meterP = meter ? meterProblem(meter.value) : null;
  if (meterP) warnings.push(`Meter: ${meterP}`);
  const nDiff = [...new Set(nmiAll.map((x) => n10(x.value)))];
  if (nDiff.length > 1) warnings.push(`NMI differs between sources: ${nmiAll.map((x) => `${x.value} (${x.source})`).join(" vs ")}.`);
  const mVals = [...(confirmed?.meter ? [{ value: confirmed.meter, source: "confirmed on site" }] : []), ...meterAll];
  if (new Set(mVals.map((x) => x.value.replace(/^0+/, ""))).size > 1) warnings.push(`Meter number differs: ${mVals.map((x) => `${x.value} (${x.source})`).join(" vs ")}.`);
  return { nmi, nmiAll, nmiProblem: nmiP, meter, meterAll, meterProblem: meterP, confirmed, warnings };
}

/** Text from an email attachment (.eml / .txt / .html): crude but enough for the parser. */
export function emailText(bytes: Uint8Array): string {
  let t = new TextDecoder().decode(bytes.slice(0, 400_000));
  t = t.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return t.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ");
}

const READ_PROMPT = `You transcribe Australian solar job documents. Say what this document is and copy, VERBATIM, every line that states any of:
- export limit / approved export capacity (kW), zero export
- approved inverter / generating system / battery capacity (kW, kVA, kWh), number of phases
- application / reference / approval number and the approval date
- conditions (emergency backstop, remote management, generation management, export limiting device, dynamic export)
- NMI, meter number
- installed inverter / battery capacity (on a proposal or quote)
For a Western Power approval copy the whole sentences "limit total export to maximum …" and "… locally applied export limit of … kW", and the "EGA tracking code", "Approval expires on", "Energy Source", "Emergency solar management solution", "Total inverter kVA", inverter and battery equipment lines, and "Battery configuration…" lines.
Return JSON only: {"kind":"prelim|proposal|bill|other","lines":["..."]}. kind "prelim" = a Western Power / Synergy preliminary approval, embedded generation approval or the approval email; "bill" = an electricity bill. Do not include names, addresses (no "Location" line), phone numbers, emails or prices. Max 40 lines.`;

/** Read one attachment's relevant lines. Emails are parsed directly; PDFs / photos go to the AI as a transcription only. */
export async function readDocument(a: AttachmentRecord, fetchImpl: typeof fetch = fetch): Promise<DocRead> {
  if (serviceMode() === "mock") return MOCK_DOC_LINES[a.uuid] || { kind: "other", lines: [] };
  const fk = fileKind(a);
  try {
    if (fk === "email") {
      const t = emailText((await downloadAttachment(a.uuid)).bytes);
      const lines = t.split(/\n/).map((l) => l.trim()).filter((l) => /export|kw|kva|kwh|phase|nmi|meter|ref|application|approv|backstop|remote|date/i.test(l) && l.length < 240).slice(0, 40);
      return { kind: looksLikePrelim(t) ? "prelim" : looksLikeBill(t) ? "bill" : "other", lines: lines.filter((l) => !/^location:/i.test(l)) };
    }
    const key = readEnv("OPENAI_API_KEY");
    if (!key) return { kind: "other", lines: [], error: "no AI key" };
    if (fk !== "pdf" && fk !== "image") return { kind: "other", lines: [], error: "unsupported file" };
    const f = await downloadAttachment(a.uuid);
    if (f.bytes.length > 12_000_000) return { kind: "other", lines: [], error: "file too big" };
    let b64 = "";
    for (let i = 0; i < f.bytes.length; i += 0x8000) b64 += String.fromCharCode(...f.bytes.subarray(i, i + 0x8000));
    b64 = btoa(b64);
    const part =
      fk === "pdf"
        ? { type: "file", file: { filename: "document.pdf", file_data: `data:application/pdf;base64,${b64}` } }
        : { type: "image_url", image_url: { url: `data:${/image\//.test(f.contentType) ? f.contentType : "image/jpeg"};base64,${b64}`, detail: "high" } };
    const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: readEnv("OPENAI_VISION_MODEL") || "gpt-4.1-mini", temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "user", content: [{ type: "text", text: READ_PROMPT }, part] }] }),
    });
    if (!res.ok) return { kind: "other", lines: [], error: `AI ${res.status}` };
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const out = JSON.parse((body.choices?.[0]?.message?.content || "{}").replace(/^```(?:json)?|```$/gi, "")) as { kind?: string; lines?: unknown[] };
    const lines = (Array.isArray(out.lines) ? out.lines : []).map((l) => String(l).slice(0, 240)).filter((l) => !/^location:/i.test(l)).slice(0, 40);
    const kind = out.kind === "prelim" || out.kind === "proposal" || out.kind === "bill" ? out.kind : looksLikePrelim(lines.join("\n")) ? "prelim" : "other";
    return { kind, lines };
  } catch (e) {
    return { kind: "other", lines: [], error: (e as Error).message.slice(0, 80) };
  }
}

/** Suggest the meter number from a photo of the meter (the tech confirms it). Mock / no key: no suggestion. */
export async function readMeterPhoto(photo: { mime: string; base64: string }, fetchImpl: typeof fetch = fetch): Promise<{ meter: string; nmi: string; note: string }> {
  const key = readEnv("OPENAI_API_KEY");
  if (serviceMode() === "mock" || !key) return { meter: "", nmi: "", note: "Type the number from the meter face." };
  try {
    const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: readEnv("OPENAI_VISION_MODEL") || "gpt-4.1-mini", temperature: 0, response_format: { type: "json_object" },
        messages: [{ role: "user", content: [{ type: "text", text: 'This is an Australian electricity meter. Copy the meter number (serial, often 10 digits, sometimes on a barcode label) and the NMI if printed. Never guess: leave blank if not clearly legible. JSON only: {"meter":"","nmi":"","note":"what label it came from"}' }, { type: "image_url", image_url: { url: `data:${photo.mime};base64,${photo.base64}`, detail: "high" } }] }],
      }),
    });
    if (!res.ok) return { meter: "", nmi: "", note: "Couldn't read the photo: type the number." };
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const o = JSON.parse(body.choices?.[0]?.message?.content || "{}") as { meter?: string; nmi?: string; note?: string };
    return { meter: String(o.meter || "").toUpperCase().replace(/\s/g, "").slice(0, 14), nmi: String(o.nmi || "").replace(/\s/g, "").slice(0, 11), note: String(o.note || "").slice(0, 120) };
  } catch {
    return { meter: "", nmi: "", note: "Couldn't read the photo: type the number." };
  }
}
