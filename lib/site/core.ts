import type { SqlLike } from "@/lib/timesheets/core";
import { ValidationError } from "@/lib/timesheets/types";
import { DEFAULT_EXPORT_TEXT } from "./types";
import type { SiteSettings, StuckMessage, StuckThread, VarItem, VarLine, Variation, VariationKind, WritebackResult, LayoutChange } from "./types";
import { LAYOUT_REASONS } from "./types";

/**
 * On-site tools, stored in the TimesheetStore Durable Object ("site.<method>"). ServiceM8 stays the master record:
 * this only holds what the app needs to get a customer signature or an office answer, and the write-back log.
 * Variation prices are office data (never in git). Seeds are item names only, prices blank ("set price").
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS site_var_items (id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'each', price REAL, active INTEGER DEFAULT 1, ord INTEGER DEFAULT 0, note TEXT DEFAULT '', updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS site_variations (id TEXT PRIMARY KEY, kind TEXT NOT NULL, job_uuid TEXT NOT NULL, job_number TEXT, status TEXT NOT NULL, data TEXT NOT NULL, token TEXT, token_expires TEXT, created_by TEXT, created_at TEXT, updated_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS site_variations_job ON site_variations (job_uuid)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS site_variations_token ON site_variations (token)`,
  `CREATE TABLE IF NOT EXISTS site_threads (id TEXT PRIMARY KEY, job_uuid TEXT NOT NULL, job_number TEXT, staff_id TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS site_outbox (id TEXT PRIMARY KEY, job_uuid TEXT, kind TEXT, ref_id TEXT, mode TEXT, ok INTEGER, data TEXT NOT NULL, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS site_content (name TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS site_client_ids (id TEXT PRIMARY KEY, result TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS site_doc_reads (att_uuid TEXT PRIMARY KEY, job_uuid TEXT, data TEXT NOT NULL, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS site_meter_confirms (job_uuid TEXT PRIMARY KEY, data TEXT NOT NULL, at TEXT)`,
];

/** Names only. Prices are set by the office in the app (Office → Job site → Variation prices). */
export const SEED_VARIATIONS: { name: string; unit: string; note?: string }[] = [
  { name: "Switchboard upgrade", unit: "each" },
  { name: "Extra conduit run", unit: "m" },
  { name: "Asbestos found (stop work, licensed removal needed)", unit: "each", note: "Stop work. Do not drill or cut. Call the office." },
  { name: "Meter issue (meter box / meter panel work)", unit: "each" },
  { name: "Extra panel", unit: "each" },
  { name: "Roof access (scaffold, EWP or edge protection)", unit: "each" },
  { name: "Extra cable run (AC or DC)", unit: "m" },
  { name: "Additional isolator / protection", unit: "each" },
];

const DEFAULTS: SiteSettings = { liveWriteback: false, liveJobs: [], lineItems: true, noShowWaitMin: 15, exportLimitText: DEFAULT_EXPORT_TEXT, officePhone: "" };
const MAX_CONTENT = 900_000;
const LINK_DAYS = 14;
type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));

function rid(prefix: string): string {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return `${prefix}-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
function token(): string {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type Actor = { id: string; name: string };
export type MsgInput = { text?: string; transcript?: string; photoIds?: string[]; sources?: StuckMessage["sources"]; refs?: string[]; suggest?: StuckMessage["suggest"]; fallback?: boolean };

export class SiteCore {
  constructor(private sql: SqlLike, private clock: () => Date = () => new Date()) {
    for (const q of SCHEMA) this.sql.run(q);
    if (!this.sql.all(`SELECT key FROM site_settings WHERE key='seed:variations-v1'`).length) {
      SEED_VARIATIONS.forEach((s, i) => {
        this.sql.run(`INSERT OR IGNORE INTO site_var_items (id, name, unit, price, active, ord, note, updated_at) VALUES (?,?,?,?,?,?,?,?)`, `var-${i + 1}`, s.name, s.unit, null, 1, i, s.note || "", this.now());
      });
      this.sql.run(`INSERT INTO site_settings (key, value) VALUES ('seed:variations-v1', ?)`, JSON.stringify(this.now()));
    }
  }
  private now(): string {
    return this.clock().toISOString();
  }
  /** Replays of an offline/queued submit return the first result. */
  private once<T>(clientId: unknown, fn: () => T): T {
    const id = typeof clientId === "string" && clientId ? clientId.slice(0, 80) : "";
    if (id) {
      const hit = this.sql.all(`SELECT result FROM site_client_ids WHERE id=?`, id)[0];
      if (hit) return JSON.parse(str(hit.result)) as T;
    }
    const out = fn();
    if (id) this.sql.run(`INSERT OR REPLACE INTO site_client_ids (id, result, at) VALUES (?,?,?)`, id, JSON.stringify(out), this.now());
    return out;
  }

  // ---------- settings ----------
  getSettings(): SiteSettings {
    const r = this.sql.all(`SELECT value FROM site_settings WHERE key='settings'`)[0];
    return { ...DEFAULTS, ...(r ? (JSON.parse(str(r.value)) as Partial<SiteSettings>) : {}) };
  }
  saveSettings(input: Partial<SiteSettings>): SiteSettings {
    const cur = this.getSettings();
    const next: SiteSettings = {
      liveWriteback: input.liveWriteback == null ? cur.liveWriteback : Boolean(input.liveWriteback),
      liveJobs: input.liveJobs == null ? cur.liveJobs : [...new Set((Array.isArray(input.liveJobs) ? input.liveJobs : String(input.liveJobs).split(/[\s,]+/)).map((j) => String(j).replace(/^#/, "").trim()).filter(Boolean))].slice(0, 20),
      lineItems: input.lineItems == null ? cur.lineItems : Boolean(input.lineItems),
      noShowWaitMin: input.noShowWaitMin == null ? cur.noShowWaitMin : Math.round(Number(input.noShowWaitMin)),
      exportLimitText: input.exportLimitText == null ? cur.exportLimitText : String(input.exportLimitText).trim() || DEFAULT_EXPORT_TEXT,
      officePhone: input.officePhone == null ? cur.officePhone : String(input.officePhone).trim().slice(0, 30),
    };
    if (next.officePhone && (!/^\+?[\d\s()-]{6,20}$/.test(next.officePhone) || next.officePhone.replace(/\D/g, "") === "0400000000")) throw new ValidationError({ officePhone: "Enter the office phone number (digits, spaces, + or brackets)." });
    if (!Number.isFinite(next.noShowWaitMin) || next.noShowWaitMin < 0 || next.noShowWaitMin > 120) throw new ValidationError({ noShowWaitMin: "Wait time must be 0 to 120 minutes." });
    if (next.exportLimitText.length > 1500) throw new ValidationError({ exportLimitText: "Keep the export-limit wording under 1500 characters." });
    this.sql.run(`INSERT OR REPLACE INTO site_settings (key, value) VALUES ('settings', ?)`, JSON.stringify(next));
    return next;
  }

  // ---------- job documents read once (prelim approval / proposal transcriptions) ----------
  getDocReads(ids: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const id of ids.slice(0, 40)) {
      const r = this.sql.all(`SELECT data FROM site_doc_reads WHERE att_uuid=?`, id)[0];
      if (r) out[id] = JSON.parse(str(r.data));
    }
    return out;
  }
  saveDocRead(attUuid: string, jobUuid: string, data: unknown): void {
    this.sql.run(`INSERT OR REPLACE INTO site_doc_reads (att_uuid, job_uuid, data, at) VALUES (?,?,?,?)`, attUuid, jobUuid, JSON.stringify(data).slice(0, 20_000), this.now());
  }
  // ---------- meter number confirmed on site ----------
  getMeterConfirm(jobUuid: string): Record<string, unknown> | null {
    const r = this.sql.all(`SELECT data FROM site_meter_confirms WHERE job_uuid=?`, jobUuid)[0];
    return r ? (JSON.parse(str(r.data)) as Record<string, unknown>) : null;
  }
  saveMeterConfirm(jobUuid: string, input: { meter: string; nmi?: string; photoId?: string | null; clientId?: string; writeback?: string }, actor: string): Record<string, unknown> {
    return this.once(input.clientId, () => {
      const meter = str(input.meter).toUpperCase().replace(/\s/g, "").slice(0, 20);
      if (!/^[0-9A-Z-]{5,14}$/.test(meter) || !/\d{4,}/.test(meter)) throw new ValidationError({ meter: "Meter number should be 5 to 14 letters or numbers, with the digits from the meter face." });
      const nmi = str(input.nmi).toUpperCase().replace(/[\s-]/g, "").slice(0, 12);
      if (nmi && !/^[0-9A-Z]{10,11}$/.test(nmi)) throw new ValidationError({ nmi: "NMI should be 10 characters (11 with the check digit)." });
      const data = { meter, nmi, photoId: input.photoId ? str(input.photoId).slice(0, 80) : null, by: actor, at: this.now(), writeback: str(input.writeback).slice(0, 40) };
      this.sql.run(`INSERT OR REPLACE INTO site_meter_confirms (job_uuid, data, at) VALUES (?,?,?)`, jobUuid, JSON.stringify(data), this.now());
      return data;
    });
  }

  // ---------- variation price list ----------
  private item(r: Row): VarItem {
    return { id: str(r.id), name: str(r.name), unit: str(r.unit) || "each", price: r.price == null ? null : Number(r.price), active: Number(r.active) === 1, order: Number(r.ord) || 0, note: str(r.note) };
  }
  listVarItems(includeInactive = false): VarItem[] {
    return this.sql.all(`SELECT * FROM site_var_items ${includeInactive ? "" : "WHERE active=1"} ORDER BY ord, name`).map((r) => this.item(r));
  }
  saveVarItem(input: Partial<VarItem>): VarItem {
    const issues: Record<string, string> = {};
    const name = str(input.name).trim();
    const unit = str(input.unit || "each").trim();
    if (!name || name.length > 120) issues.name = "Name the variation (up to 120 characters).";
    if (!unit || unit.length > 20) issues.unit = "Unit, e.g. each, m, hr.";
    const price = input.price == null || (input.price as unknown) === "" ? null : Number(input.price);
    if (price != null && (!Number.isFinite(price) || price < 0 || price > 100000)) issues.price = "Price ex GST, 0 or more (blank = set price later).";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const id = input.id || rid("var");
    const exists = this.sql.all(`SELECT ord FROM site_var_items WHERE id=?`, id)[0];
    const order = input.order != null ? Number(input.order) : exists ? Number(exists.ord) : this.sql.all(`SELECT COUNT(*) AS n FROM site_var_items`)[0].n;
    this.sql.run(
      `INSERT OR REPLACE INTO site_var_items (id, name, unit, price, active, ord, note, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
      id, name, unit, price == null ? null : Math.round(price * 100) / 100, input.active === false ? 0 : 1, Number(order) || 0, str(input.note).slice(0, 300), this.now(),
    );
    return this.item(this.sql.all(`SELECT * FROM site_var_items WHERE id=?`, id)[0]);
  }

  // ---------- variations + layout approvals ----------
  private variation(r: Row): Variation {
    const d = JSON.parse(str(r.data)) as Omit<Variation, "id" | "kind" | "jobUuid" | "jobNumber" | "status" | "token" | "tokenExpires">;
    return { ...d, id: str(r.id), kind: str(r.kind) as VariationKind, jobUuid: str(r.job_uuid), jobNumber: str(r.job_number), status: str(r.status) as Variation["status"], token: r.token ? str(r.token) : null, tokenExpires: r.token_expires ? str(r.token_expires) : null };
  }
  private saveRow(v: Variation): Variation {
    const { id, kind, jobUuid, jobNumber, status, token: tk, tokenExpires, ...data } = v;
    this.sql.run(
      `INSERT OR REPLACE INTO site_variations (id, kind, job_uuid, job_number, status, data, token, token_expires, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, kind, jobUuid, jobNumber, status, JSON.stringify(data), tk, tokenExpires, v.createdBy, v.createdAt, this.now(),
    );
    return v;
  }
  getVariation(id: string): Variation {
    const r = this.sql.all(`SELECT * FROM site_variations WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Variation not found."), { status: 404 });
    return this.variation(r);
  }
  listVariations(filter: { jobUuid?: string; status?: string; limit?: number } = {}): Variation[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.jobUuid) (where.push("job_uuid=?"), args.push(filter.jobUuid));
    if (filter.status) (where.push("status=?"), args.push(filter.status));
    return this.sql
      .all(`SELECT * FROM site_variations ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ?`, ...args, Math.min(filter.limit || 100, 500))
      .map((r) => this.variation(r));
  }
  createVariation(
    input: { kind: VariationKind; jobUuid: string; jobNumber: string; address?: string; customer?: string; lines?: { itemId: string; qty: number }[]; reason?: string; photoIds?: string[]; layout?: LayoutChange | null; clientId?: string },
    actor: Actor,
  ): Variation {
    return this.once(input.clientId, () => {
      const issues: Record<string, string> = {};
      const kind = input.kind === "layout" ? "layout" : "variation";
      if (!input.jobUuid) issues.job = "Open the job first.";
      const items = new Map(this.listVarItems(true).map((i) => [i.id, i]));
      const lines: VarLine[] = [];
      for (const l of input.lines || []) {
        const it = items.get(l.itemId);
        const qty = Number(l.qty);
        if (!it) issues.lines = "A variation item no longer exists. Refresh the list.";
        else if (!Number.isFinite(qty) || qty <= 0 || qty > 1000) issues.lines = `Quantity for ${it.name} must be more than 0.`;
        else lines.push({ itemId: it.id, name: it.name, unit: it.unit, qty: Math.round(qty * 100) / 100, price: it.price });
      }
      const reason = str(input.reason).trim().slice(0, 2000);
      let layout: LayoutChange | null = null;
      if (kind === "variation" && !lines.length) issues.lines = "Pick at least one variation item.";
      if (kind === "variation" && !reason) issues.reason = "Say why (what you found on site).";
      if (kind === "layout") {
        const l = input.layout;
        if (!l?.markupPhotoId) issues.layout = "Mark the new panel positions on the layout or a roof photo.";
        const reasons = (l?.reasons || []).filter((r) => (LAYOUT_REASONS as readonly string[]).includes(r));
        if (!reasons.length) issues.reasons = "Pick at least one reason.";
        if (l) layout = { markupPhotoId: str(l.markupPhotoId), background: str(l.background).slice(0, 80), reasons, productionImpact: str(l.productionImpact).trim().slice(0, 500) };
      }
      if (Object.keys(issues).length) throw new ValidationError(issues);
      const v: Variation = {
        id: rid(kind === "layout" ? "lay" : "vo"), kind, jobUuid: input.jobUuid, jobNumber: str(input.jobNumber).replace(/^#/, ""), address: str(input.address).slice(0, 200), customer: str(input.customer).slice(0, 120),
        status: "awaiting", lines, reason, photoIds: (input.photoIds || []).map(String).slice(0, 12), layout, createdBy: actor.id, createdByName: actor.name, createdAt: this.now(),
        token: null, tokenExpires: null, signedAt: null, signerName: null, signaturePhotoId: null, signedVia: null, writeback: null,
      };
      return this.saveRow(v);
    });
  }
  /** Make (or reuse) the customer approve link. The tech shares it from their own phone; the app never sends it. */
  shareLink(id: string): { token: string; expires: string } {
    const v = this.getVariation(id);
    if (v.status !== "awaiting") throw new ValidationError({ status: v.status === "signed" ? "Already signed." : "This variation was cancelled." });
    if (v.token && v.tokenExpires && v.tokenExpires > this.now()) return { token: v.token, expires: v.tokenExpires };
    const expires = new Date(this.clock().getTime() + LINK_DAYS * 86400_000).toISOString();
    v.token = token();
    v.tokenExpires = expires;
    this.saveRow(v);
    return { token: v.token, expires };
  }
  byToken(tk: string): Variation | null {
    if (!tk || tk.length < 16) return null;
    const r = this.sql.all(`SELECT * FROM site_variations WHERE token=?`, tk)[0];
    if (!r) return null;
    const v = this.variation(r);
    if (v.status === "awaiting" && v.tokenExpires && v.tokenExpires < this.now()) return null;
    return v;
  }
  sign(id: string, input: { signerName: string; signaturePhotoId: string; via: "phone" | "link"; token?: string }): Variation {
    const v = this.getVariation(id);
    if (v.status === "signed") return v;
    if (v.status !== "awaiting") throw new ValidationError({ status: "This variation was cancelled." });
    if (input.via === "link" && (!input.token || input.token !== v.token || (v.tokenExpires || "") < this.now())) throw new ValidationError({ token: "This approval link has expired. Ask the installer for a new one." });
    const signerName = str(input.signerName).trim().slice(0, 120);
    const issues: Record<string, string> = {};
    if (signerName.length < 2) issues.signerName = "Type your full name.";
    if (!input.signaturePhotoId) issues.signature = "Sign in the box.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    v.status = "signed";
    v.signerName = signerName;
    v.signaturePhotoId = input.signaturePhotoId;
    v.signedVia = input.via;
    v.signedAt = this.now();
    // Keep the token so the customer's page can still show "signed", but it can't sign again.
    return this.saveRow(v);
  }
  cancelVariation(id: string): Variation {
    const v = this.getVariation(id);
    if (v.status === "signed") throw new ValidationError({ status: "Signed variations can't be cancelled here. Add a note on the job." });
    v.status = "cancelled";
    v.token = null;
    v.tokenExpires = null;
    return this.saveRow(v);
  }
  setVariationWriteback(id: string, result: WritebackResult): Variation {
    const v = this.getVariation(id);
    v.writeback = result;
    this.logWriteback(v.jobUuid, v.kind, v.id, result);
    return this.saveRow(v);
  }

  // ---------- I'm stuck ----------
  private thread(r: Row): StuckThread {
    const d = JSON.parse(str(r.data)) as Pick<StuckThread, "address" | "staffName" | "handbook" | "messages" | "writebacks" | "outcome" | "fix" | "faqSuggested">;
    return { ...({ outcome: null, fix: "", faqSuggested: false } as Pick<StuckThread, "outcome" | "fix" | "faqSuggested">), ...d, id: str(r.id), jobUuid: str(r.job_uuid), jobNumber: str(r.job_number), staffId: str(r.staff_id), status: str(r.status) as StuckThread["status"], createdAt: str(r.created_at), updatedAt: str(r.updated_at) };
  }
  private saveThread(t: StuckThread): StuckThread {
    const { id, jobUuid, jobNumber, staffId, status, createdAt, ...data } = t;
    t.updatedAt = this.now();
    this.sql.run(
      `INSERT OR REPLACE INTO site_threads (id, job_uuid, job_number, staff_id, status, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
      id, jobUuid, jobNumber, staffId, status, JSON.stringify({ ...data, updatedAt: undefined }), createdAt, t.updatedAt,
    );
    return t;
  }
  getThread(id: string): StuckThread {
    const r = this.sql.all(`SELECT * FROM site_threads WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Thread not found."), { status: 404 });
    return this.thread(r);
  }
  listThreads(filter: { jobUuid?: string; staffId?: string; status?: string; officeOnly?: boolean; limit?: number } = {}): StuckThread[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.jobUuid) (where.push("job_uuid=?"), args.push(filter.jobUuid));
    if (filter.staffId) (where.push("staff_id=?"), args.push(filter.staffId));
    if (filter.status) (where.push("status=?"), args.push(filter.status));
    return this.sql
      .all(`SELECT * FROM site_threads ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'answered' THEN 1 WHEN 'ai' THEN 2 ELSE 3 END, updated_at DESC LIMIT ?`, ...args, Math.min(filter.limit || 100, 500))
      .map((r) => this.thread(r));
  }
  private message(input: MsgInput, actor: Actor, role: StuckMessage["role"]): StuckMessage {
    const text = str(input.text).trim().slice(0, 4000);
    const transcript = str(input.transcript).trim().slice(0, 4000);
    const photoIds = (input.photoIds || []).map(String).slice(0, 8);
    if (!text && !transcript && !photoIds.length) throw new ValidationError({ text: "Add a photo, a voice note or a few words." });
    const extra = role === "ai" ? { sources: (input.sources || []).slice(0, 10), refs: (input.refs || []).slice(0, 12), suggest: input.suggest || [], fallback: Boolean(input.fallback) } : {};
    return { id: rid("msg"), author: actor.id, authorName: actor.name, role, text, transcript, photoIds, at: this.now(), ...extra };
  }
  createThread(input: { jobUuid: string; jobNumber: string; address?: string; text?: string; transcript?: string; photoIds?: string[]; clientId?: string; escalate?: boolean }, actor: Actor): StuckThread {
    return this.once(input.clientId, () => {
      if (!input.jobUuid) throw new ValidationError({ job: "Open the job first." });
      const msg = this.message(input, actor, "tech");
      const t: StuckThread = { id: rid("stk"), jobUuid: input.jobUuid, jobNumber: str(input.jobNumber).replace(/^#/, ""), address: str(input.address).slice(0, 200), staffId: actor.id, staffName: actor.name, status: input.escalate ? "open" : "ai", outcome: input.escalate ? "escalated" : null, fix: "", faqSuggested: false, createdAt: this.now(), updatedAt: this.now(), handbook: false, messages: [msg], writebacks: [] };
      return this.saveThread(t);
    });
  }
  addMessage(id: string, input: MsgInput & { clientId?: string }, actor: Actor, role: StuckMessage["role"]): StuckThread {
    return this.once(input.clientId, () => {
      const t = this.getThread(id);
      t.messages.push(this.message(input, actor, role));
      if (t.messages.length > 200) t.messages = t.messages.slice(-200);
      if (role === "office") t.status = "answered";
      else if (role === "tech" && t.status === "closed") t.status = t.outcome === "escalated" ? "open" : "ai";
      else if (role === "tech" && t.status === "answered") t.status = "open";
      return this.saveThread(t);
    });
  }
  /** Outcome of a fault-finding conversation. Escalate hands it to the office; fixed closes it with the fix summary. */
  /** One AI reply per tech message, even when a queued message is replayed twice at once. */
  claimAiTurn(id: string): boolean {
    const t = this.getThread(id);
    const last = t.messages[t.messages.length - 1];
    if (!last || last.role !== "tech" || t.status !== "ai") return false;
    const key = `ai-claim:${id}`;
    const r = this.sql.all(`SELECT value FROM site_settings WHERE key=?`, key)[0];
    const prev = r ? (JSON.parse(str(r.value)) as { msg: string; at: number }) : null;
    const nowMs = this.clock().getTime();
    if (prev && prev.msg === last.id && nowMs - prev.at < 120_000) return false;
    this.sql.run(`INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)`, key, JSON.stringify({ msg: last.id, at: nowMs }));
    return true;
  }
  setOutcome(id: string, outcome: "fixed" | "warranty" | "escalated" | "called", fix = ""): StuckThread {
    const t = this.getThread(id);
    t.outcome = outcome;
    if (outcome === "escalated") t.status = "open";
    if (outcome === "fixed") {
      t.status = "closed";
      t.fix = str(fix).trim().slice(0, 2000);
      t.faqSuggested = Boolean(t.fix);
    }
    return this.saveThread(t);
  }
  setThreadStatus(id: string, status: StuckThread["status"]): StuckThread {
    const t = this.getThread(id);
    t.status = status;
    return this.saveThread(t);
  }
  setThreadHandbook(id: string, on: boolean): StuckThread {
    const t = this.getThread(id);
    t.handbook = on;
    return this.saveThread(t);
  }
  addThreadWriteback(id: string, result: WritebackResult): StuckThread {
    const t = this.getThread(id);
    t.writebacks = [...t.writebacks, result].slice(-20);
    this.logWriteback(t.jobUuid, "stuck", t.id, result);
    return this.saveThread(t);
  }

  // ---------- write-back log ----------
  logWriteback(jobUuid: string, kind: string, refId: string, result: WritebackResult): void {
    this.sql.run(`INSERT OR REPLACE INTO site_outbox (id, job_uuid, kind, ref_id, mode, ok, data, at) VALUES (?,?,?,?,?,?,?,?)`, result.id, jobUuid, kind, refId, result.mode, result.ok ? 1 : 0, JSON.stringify(result), result.at);
  }
  listOutbox(limit = 50): (WritebackResult & { jobUuid: string; kind: string; refId: string })[] {
    return this.sql.all(`SELECT * FROM site_outbox ORDER BY at DESC LIMIT ?`, Math.min(limit, 300)).map((r) => ({ ...(JSON.parse(str(r.data)) as WritebackResult), jobUuid: str(r.job_uuid), kind: str(r.kind), refId: str(r.ref_id) }));
  }

  // ---------- guides content (fault codes, commissioning, stop-work, brand support), uploaded, never in git ----------
  putContent(files: { name: string; body: string }[], replace = false): { count: number; names: string[] } {
    if (!Array.isArray(files) || !files.length) throw new ValidationError({ files: "No files." });
    for (const f of files) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}\.(json|md)$/.test(str(f?.name))) throw new ValidationError({ [str(f?.name)]: "Name must be a .json or .md path." });
      if (typeof f.body !== "string" || f.body.length > MAX_CONTENT) throw new ValidationError({ [f.name]: "File too large." });
      if (f.name.endsWith(".json")) {
        try {
          JSON.parse(f.body);
        } catch {
          throw new ValidationError({ [f.name]: "Not valid JSON." });
        }
      }
    }
    if (replace) this.sql.run(`DELETE FROM site_content`);
    for (const f of files) this.sql.run(`INSERT OR REPLACE INTO site_content (name, body, updated_at) VALUES (?,?,?)`, f.name, f.body, this.now());
    return { count: files.length, names: files.map((f) => f.name) };
  }
  getContent(): { name: string; body: string; updatedAt: string }[] {
    return this.sql.all(`SELECT * FROM site_content ORDER BY name`).map((r) => ({ name: str(r.name), body: str(r.body), updatedAt: str(r.updated_at) }));
  }
}
