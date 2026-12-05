import type { JobRecord } from "./types";

/** One row of the cached job index. Kept small so a re-search is cheap. */
export type IndexedJob = JobRecord & {
  purchaseOrder: string;
  active: boolean;
  date: string;
};

export type SearchResult = { jobs: IndexedJob[]; total: number };

export const SEARCH_LIMIT = 50;
const STATUS_ORDER: Record<string, number> = { "Work Order": 0, Quote: 1, Completed: 2, Unsuccessful: 3 };

function asText(value: unknown): string {
  return value == null ? "" : String(value);
}

/** Lower case, single spaces. */
export function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Letters and digits only, so "JOB-0868199", "job 0868199" and "0868199" line up. */
export function compact(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** "#4324", "Job 4324", "job no. 4324", "WO 4324", "PO: 4324" → "4324". Plain text is left alone. */
export function stripJobPrefix(query: string): string {
  const trimmed = query.trim();
  const stripped = trimmed.replace(/^(?:job|wo|po|work\s*order|purchase\s*order|order)?\s*(?:no\.?|number|num|#)?\s*[:#-]?\s*(?=\S*\d)/i, "");
  return stripped || trimmed;
}

export function toIndexedJob(raw: Record<string, unknown>, companyName = ""): IndexedJob {
  return {
    uuid: asText(raw.uuid),
    jobNumber: asText(raw.generated_job_id || raw.job_number || raw.uuid),
    status: asText(raw.status),
    address: asText(raw.job_address).replace(/\s*\n\s*/g, ", "),
    description: asText(raw.job_description).slice(0, 240),
    companyName: companyName || asText(raw.company_name || raw.billing_contact),
    companyUuid: asText(raw.company_uuid) || undefined,
    purchaseOrder: asText(raw.purchase_order_number).trim(),
    active: asText(raw.active) !== "0",
    date: asText(raw.date || raw.edit_date),
  };
}

type Prepared = { job: IndexedJob; jobNo: string; po: string; text: string; textCompact: string; head: string };

/** Lower-cased search strings, built once per index (not per keystroke). */
const prepared = new WeakMap<IndexedJob[], Prepared[]>();

function prepare(index: IndexedJob[]): Prepared[] {
  let rows = prepared.get(index);
  if (!rows) {
    rows = index.map((job) => {
      const all = [job.companyName, job.address, job.purchaseOrder, job.jobNumber, job.description].join(" ");
      return {
        job,
        jobNo: compact(job.jobNumber),
        po: compact(job.purchaseOrder),
        text: normalise(all),
        textCompact: compact(all),
        head: normalise(`${job.companyName} ${job.address}`),
      };
    });
    prepared.set(index, rows);
  }
  return rows;
}

function score(row: Prepared, q: string, qCompact: string, tokens: string[], tokensCompact: string[]): number {
  const { jobNo, po } = row;
  if (qCompact && jobNo === qCompact) return 100;
  if (qCompact && po === qCompact) return 95;
  if (qCompact.length >= 3 && po && (po.endsWith(qCompact) || po.startsWith(qCompact))) return 85;
  if (qCompact.length >= 3 && po.includes(qCompact)) return 80;
  if (qCompact && jobNo.startsWith(qCompact)) return 70;
  for (let i = 0; i < tokens.length; i++) {
    if (!row.text.includes(tokens[i]) && !(tokensCompact[i] && row.textCompact.includes(tokensCompact[i]))) return 0;
  }
  if (row.head.includes(q)) return 60;
  if (tokens.every((t) => row.head.includes(t))) return 50;
  return 30; // matched in description or across fields
}

function byRecent(a: IndexedJob, b: IndexedJob): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return Number(b.jobNumber) - Number(a.jobNumber) || 0;
}

/**
 * Searches every job in the index: all statuses, all ages, deleted (inactive) last.
 * Empty query lists open work orders, newest first.
 */
export function searchJobs(index: IndexedJob[], rawQuery: string, limit = SEARCH_LIMIT): SearchResult {
  const query = stripJobPrefix(rawQuery);
  const q = normalise(query);
  if (!q) {
    const open = index.filter((job) => job.active && job.status === "Work Order").sort(byRecent);
    return { jobs: open.slice(0, limit), total: open.length };
  }
  const qCompact = compact(query);
  const tokens = q.split(" ").filter(Boolean);
  const tokensCompact = tokens.map(compact);
  const hits: { job: IndexedJob; s: number }[] = [];
  for (const row of prepare(index)) {
    const s = score(row, q, qCompact, tokens, tokensCompact);
    if (s > 0) hits.push({ job: row.job, s });
  }
  hits.sort(
    (a, b) =>
      b.s - a.s ||
      Number(b.job.active) - Number(a.job.active) ||
      byRecent(a.job, b.job) ||
      (STATUS_ORDER[a.job.status] ?? 9) - (STATUS_ORDER[b.job.status] ?? 9),
  );
  return { jobs: hits.slice(0, limit).map((h) => h.job), total: hits.length };
}
