import type { FormFileContext, FormJob } from "./registry-types";

/** yyyy-mm-dd in Perth time (the worker clock is UTC). */
export function isoDay(when: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Perth", year: "numeric", month: "2-digit", day: "2-digit" }).format(when);
}

export function safePart(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || "").trim().replace(/\s+/g, "-").replace(/[^A-Za-z0-9_-]+/g, "");
  return cleaned || fallback;
}

export function val(ctx: FormFileContext, id: string): string {
  return (ctx.values[id]?.value || "").trim();
}

const LOC8_JOB = /\b(JOB-\d{5,})\b/i;
const WORKS_ORDER = /\bW\/?O[:#\s-]*(\d{6,}(?:[\s-]\d{1,2})?)\b/i;

/** Programmed / PFM / Loc8 work: Loc8 number in the PO or description, or Programmed in the client name. */
export function isProgrammedJob(job: FormJob): boolean {
  const text = `${job.purchaseOrder || ""} ${job.description || ""}`;
  if (LOC8_JOB.test(text) || /\bVOI-\d{5,}\b/i.test(text)) return true;
  if (/\bloc8\b|\bprogrammed\b|\bPFM\b|WorkProgram:/i.test(text)) return true;
  return /programmed/i.test(job.companyName || "");
}

export function loc8JobNumber(job: FormJob): string {
  const text = `${job.purchaseOrder || ""} ${job.description || ""}`;
  return text.match(LOC8_JOB)?.[1]?.toUpperCase() || "";
}

export function worksOrderNumber(job: FormJob): string {
  const text = `${job.purchaseOrder || ""} ${job.description || ""}`;
  const m = text.match(WORKS_ORDER);
  if (m) return m[1].replace(/-/g, " ");
  const po = (job.purchaseOrder || "").trim();
  return po && !LOC8_JOB.test(po) ? po : "";
}

/** Address on one line, no state/postcode duplication. */
export function oneLine(address: string): string {
  return address.replace(/\s*\n\s*/g, ", ").trim();
}
