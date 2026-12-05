import type { SqlLike, SqlVal } from "@/lib/timesheets/core";
import { ValidationError } from "@/lib/timesheets/types";
import { CLAIM_STATES, parseState, type ClaimState, type StatusInput, type WarrantyClaimV1 } from "./claim";

/**
 * Warranty claims on SQLite, in the same Durable Object as timesheets (TimesheetStore, "main").
 * The DO routes methods named "warranty.<method>" here. Tables are created on first use; no new migration.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS warranty_claims (
    id TEXT PRIMARY KEY, job_uuid TEXT NOT NULL, job_number TEXT, status TEXT NOT NULL, brand TEXT, model TEXT, serial TEXT,
    customer TEXT, eligibility TEXT, data TEXT NOT NULL, rma TEXT, tracking TEXT, eta TEXT, invoice_ref TEXT,
    created_at TEXT, updated_at TEXT, created_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS warranty_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, claim_id TEXT NOT NULL, at TEXT, state TEXT, note TEXT, actor TEXT,
    rma TEXT, tracking TEXT, eta TEXT, invoice_ref TEXT, event_id TEXT, sm8 TEXT)`,
  `CREATE TABLE IF NOT EXISTS warranty_photos (id TEXT PRIMARY KEY, claim_id TEXT NOT NULL, slot TEXT, caption TEXT, mime TEXT, b64 TEXT)`,
  `CREATE INDEX IF NOT EXISTS warranty_claims_status ON warranty_claims(status)`,
  `CREATE INDEX IF NOT EXISTS warranty_history_claim ON warranty_history(claim_id, id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS warranty_history_event ON warranty_history(claim_id, event_id)`,
  `CREATE TABLE IF NOT EXISTS warranty_brands (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, updated_at TEXT, updated_by TEXT)`,
];
/** Columns added after the first deploy (tables already exist on live). */
const ADD_COLUMNS = [
  `ALTER TABLE warranty_claims ADD COLUMN is_test INTEGER DEFAULT 0`,
  `ALTER TABLE warranty_claims ADD COLUMN next_action TEXT`,
  `ALTER TABLE warranty_history ADD COLUMN next_action TEXT`,
];

export const MAX_PHOTO_B64 = 1_500_000;
export const MAX_NOTE = 2000;
const MAX_REF = 100;

export type HistoryEntry = {
  id: number;
  at: string;
  state: ClaimState;
  note: string;
  actor: string;
  rma: string | null;
  tracking: string | null;
  eta: string | null;
  invoice_ref: string | null;
  next_action: string | null;
  event_id: string | null;
  /** What was written to ServiceM8 for this entry (note uuid, PO, badge), or why not. */
  servicem8: Record<string, unknown> | null;
};

export type ClaimRecord = {
  id: string;
  jobUuid: string;
  jobNumber: string;
  status: ClaimState;
  brand: string;
  model: string;
  serial: string;
  customer: string;
  eligibility: string;
  rma: string | null;
  tracking: string | null;
  eta: string | null;
  invoiceRef: string | null;
  nextAction: string | null;
  isTest: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  claim: WarrantyClaimV1;
  history: HistoryEntry[];
};

export type PhotoInput = { id: string; slot: string; caption: string; mime: string; b64: string };

const str = (v: SqlVal) => (v == null ? "" : String(v));
const parse = <T,>(v: SqlVal, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};

export class WarrantyCore {
  constructor(private sql: SqlLike, private clock: () => Date = () => new Date()) {
    for (const q of SCHEMA) this.sql.run(q);
    const have = new Set([
      ...this.sql.all(`PRAGMA table_info(warranty_claims)`).map((r) => `warranty_claims.${r.name}`),
      ...this.sql.all(`PRAGMA table_info(warranty_history)`).map((r) => `warranty_history.${r.name}`),
    ]);
    for (const q of ADD_COLUMNS) {
      const [, table, col] = q.match(/ALTER TABLE (\w+) ADD COLUMN (\w+)/)!;
      if (!have.has(`${table}.${col}`)) this.sql.run(q);
    }
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private history(claimId: string): HistoryEntry[] {
    return this.sql.all(`SELECT * FROM warranty_history WHERE claim_id=? ORDER BY id`, claimId).map((r) => ({
      id: Number(r.id),
      at: str(r.at),
      state: str(r.state) as ClaimState,
      note: str(r.note),
      actor: str(r.actor),
      rma: (r.rma as string) || null,
      tracking: (r.tracking as string) || null,
      eta: (r.eta as string) || null,
      invoice_ref: (r.invoice_ref as string) || null,
      next_action: (r.next_action as string) || null,
      event_id: (r.event_id as string) || null,
      servicem8: parse<Record<string, unknown> | null>(r.sm8, null),
    }));
  }

  private record(r: Record<string, SqlVal>, withHistory = true): ClaimRecord {
    return {
      id: str(r.id),
      jobUuid: str(r.job_uuid),
      jobNumber: str(r.job_number),
      status: str(r.status) as ClaimState,
      brand: str(r.brand),
      model: str(r.model),
      serial: str(r.serial),
      customer: str(r.customer),
      eligibility: str(r.eligibility),
      rma: (r.rma as string) || null,
      tracking: (r.tracking as string) || null,
      eta: (r.eta as string) || null,
      invoiceRef: (r.invoice_ref as string) || null,
      nextAction: (r.next_action as string) || null,
      isTest: Number(r.is_test) === 1,
      createdAt: str(r.created_at),
      updatedAt: str(r.updated_at),
      createdBy: str(r.created_by),
      claim: parse<WarrantyClaimV1>(r.data, {} as WarrantyClaimV1),
      history: withHistory ? this.history(str(r.id)) : [],
    };
  }

  exists(id: string): boolean {
    return this.sql.all(`SELECT 1 FROM warranty_claims WHERE id=?`, id).length > 0;
  }

  /** New claim in state submitted, with its first history entry. A repeat of the same claim id returns the existing one. */
  create(claim: WarrantyClaimV1, photos: PhotoInput[], actor: string, sm8: Record<string, unknown> | null): { created: boolean; record: ClaimRecord } {
    const existing = this.get(claim.claimId);
    if (existing) return { created: false, record: existing };
    const issues: Record<string, string> = {};
    if (!claim.claimId || !claim.job?.uuid) issues.claim = "Claim id and job are required.";
    for (const p of photos) if (p.b64.length > MAX_PHOTO_B64) issues[p.slot] = "Photo too large.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const at = this.now();
    this.sql.run(
      `INSERT INTO warranty_claims (id, job_uuid, job_number, status, brand, model, serial, customer, eligibility, data, created_at, updated_at, created_by, is_test)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      claim.claimId,
      claim.job.uuid,
      claim.job.number,
      "submitted",
      claim.equipment.brand,
      claim.equipment.model,
      claim.equipment.serial,
      claim.customer.name,
      claim.eligibility,
      JSON.stringify(claim),
      at,
      at,
      actor,
      claim.isTest ? 1 : 0,
    );
    for (const p of photos) {
      this.sql.run(`INSERT OR REPLACE INTO warranty_photos (id, claim_id, slot, caption, mime, b64) VALUES (?,?,?,?,?,?)`, p.id, claim.claimId, p.slot, p.caption, p.mime, p.b64);
    }
    this.sql.run(
      `INSERT INTO warranty_history (claim_id, at, state, note, actor, sm8) VALUES (?,?,?,?,?,?)`,
      claim.claimId,
      at,
      "submitted",
      `Submitted from the app by ${claim.tech.name || actor}.`,
      actor,
      sm8 ? JSON.stringify(sm8) : null,
    );
    return { created: true, record: this.get(claim.claimId)! };
  }

  get(id: string): ClaimRecord | null {
    const row = this.sql.all(`SELECT * FROM warranty_claims WHERE id=?`, id)[0];
    return row ? this.record(row) : null;
  }

  /** new = submitted and not yet acked by the bot; open = everything not closed; all = everything. */
  list(filter: "new" | "open" | "all" = "open", since?: string): ClaimRecord[] {
    const where = filter === "new" ? `status='submitted'` : filter === "open" ? `status<>'closed'` : `1=1`;
    const rows = since
      ? this.sql.all(`SELECT * FROM warranty_claims WHERE ${where} AND updated_at>=? ORDER BY created_at`, since)
      : this.sql.all(`SELECT * FROM warranty_claims WHERE ${where} ORDER BY created_at`);
    return rows.map((r) => this.record(r));
  }

  /** Validates a status post. Returns the normalised input (no write). */
  checkStatus(id: string, raw: Record<string, unknown>): { input: StatusInput; eventId: string | null; duplicate: HistoryEntry | null } {
    const claim = this.get(id);
    if (!claim) throw Object.assign(new Error("Claim not found."), { status: 404 });
    const issues: Record<string, string> = {};
    const state = parseState(raw.state);
    if (!state) issues.state = `Unknown state. Use one of: ${CLAIM_STATES.join(", ")}.`;
    const text = (k: string, max: number) => {
      const val = raw[k];
      if (val == null || val === "") return undefined;
      if (typeof val !== "string") {
        issues[k] = "Must be a string.";
        return undefined;
      }
      if (val.length > max) issues[k] = `Max ${max} characters.`;
      return val.trim();
    };
    const input: StatusInput = {
      state: (state || "submitted") as ClaimState,
      note: text("note", MAX_NOTE),
      rma: text("rma", MAX_REF),
      tracking: text("tracking", MAX_REF),
      eta: text("eta", MAX_REF),
      invoice_ref: text("invoice_ref", MAX_REF),
      next_action: text("next_action", 500),
    };
    const eventId = text("event_id", 120) || null;
    if (state === "submitted") issues.state = "submitted is set by the app when the tech saves the form.";
    if (state === "rma_issued" && !input.rma && !claim.rma) issues.rma = "rma_issued needs the RMA number.";
    if (state === "shipped" && !input.tracking && !claim.tracking) issues.tracking = "shipped needs the tracking number.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const duplicate = eventId ? this.history(id).find((h) => h.event_id === eventId) || null : null;
    if (!duplicate && claim.status === "closed" && state !== "closed") throw new ValidationError({ state: "The claim is closed." });
    return { input, eventId, duplicate };
  }

  /** Appends a history entry and moves the claim to the state. */
  addStatus(id: string, input: StatusInput, actor: string, eventId: string | null, sm8: Record<string, unknown> | null): { entry: HistoryEntry; record: ClaimRecord } {
    const claim = this.get(id);
    if (!claim) throw Object.assign(new Error("Claim not found."), { status: 404 });
    const at = this.now();
    this.sql.run(
      `INSERT INTO warranty_history (claim_id, at, state, note, actor, rma, tracking, eta, invoice_ref, next_action, event_id, sm8) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      at,
      input.state,
      input.note || "",
      actor,
      input.rma || null,
      input.tracking || null,
      input.eta || null,
      input.invoice_ref || null,
      input.next_action || null,
      eventId,
      sm8 ? JSON.stringify(sm8) : null,
    );
    this.sql.run(
      `UPDATE warranty_claims SET status=?, rma=COALESCE(?, rma), tracking=COALESCE(?, tracking), eta=COALESCE(?, eta), invoice_ref=COALESCE(?, invoice_ref), next_action=COALESCE(?, next_action), updated_at=? WHERE id=?`,
      input.state,
      input.rma || null,
      input.tracking || null,
      input.eta || null,
      input.invoice_ref || null,
      input.next_action || null,
      at,
      id,
    );
    const record = this.get(id)!;
    return { entry: record.history[record.history.length - 1], record };
  }

  /** Server-side brand table override (office upload). */
  setBrands(rows: unknown[], actor: string): { count: number; updatedAt: string } {
    const at = this.now();
    this.sql.run(`INSERT OR REPLACE INTO warranty_brands (id, data, updated_at, updated_by) VALUES (1,?,?,?)`, JSON.stringify(rows), at, actor);
    return { count: rows.length, updatedAt: at };
  }

  brands(): { rows: unknown[]; updatedAt: string | null } {
    const r = this.sql.all(`SELECT data, updated_at FROM warranty_brands WHERE id=1`)[0];
    return r ? { rows: parse<unknown[]>(r.data, []), updatedAt: str(r.updated_at) } : { rows: [], updatedAt: null };
  }

  photo(claimId: string, photoId: string): { mime: string; b64: string; slot: string } | null {
    const row = this.sql.all(`SELECT mime, b64, slot FROM warranty_photos WHERE claim_id=? AND id=?`, claimId, photoId)[0];
    return row ? { mime: str(row.mime), b64: str(row.b64), slot: str(row.slot) } : null;
  }
}
