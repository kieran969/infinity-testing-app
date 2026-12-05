import { addDays, daysBetween, isWorkday, perthDay, perthInstant, perthTime } from "./time";
import { ValidationError, type AuditRow, type BreakRec, type Entry, type Gps, type Leave, type LeaveStatus, type LeaveType, type PushSub } from "./types";

/**
 * Timesheets and leave on SQLite. The Durable Object (lib/timesheets/do.ts) wraps this with ctx.storage.sql;
 * tests wrap it with node:sqlite. Everything is synchronous, as SQLite in a Durable Object is.
 */

export type SqlVal = string | number | null;
export type Row = Record<string, SqlVal>;
export interface SqlLike {
  all(q: string, ...p: SqlVal[]): Row[];
  run(q: string, ...p: SqlVal[]): { changes: number };
}

export type ClockAction = "in" | "out" | "break-start" | "break-end";
export type ClockInput = {
  action: ClockAction;
  /** ISO instant the action happened (device time); defaults to now. */
  at?: string;
  /** Perth day + HH:MM typed by the staff member ("entered late"). */
  day?: string;
  time?: string;
  late?: boolean;
  gps?: Gps | null;
  gpsNote?: string | null;
  /** Offline queue id; a repeat is ignored. */
  clientId?: string;
  /** Check-out only: total break minutes when they were not tapped during the day. */
  breakMinutes?: number | null;
};

export type LeaveInput = {
  type: LeaveType;
  startDay: string;
  endDay: string;
  partDay?: boolean;
  hours?: number | null;
  note?: string;
  certificate?: { mime: string; base64: string } | null;
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, day TEXT NOT NULL,
    start_at TEXT, end_at TEXT, start_gps TEXT, end_gps TEXT, start_gps_note TEXT, end_gps_note TEXT,
    start_late INTEGER DEFAULT 0, end_late INTEGER DEFAULT 0, start_source TEXT, end_source TEXT,
    breaks TEXT DEFAULT '[]', note TEXT, edited INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT,
    UNIQUE(staff_id, day))`,
  `CREATE TABLE IF NOT EXISTS leave (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, type TEXT NOT NULL, start_day TEXT NOT NULL, end_day TEXT NOT NULL,
    part_day INTEGER DEFAULT 0, hours REAL, note TEXT, status TEXT NOT NULL, cert_mime TEXT, cert_b64 TEXT,
    decided_by TEXT, decided_at TEXT, decision_note TEXT, sm8_status TEXT, sm8_payload TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, actor TEXT, staff_id TEXT, entity TEXT, entity_id TEXT, action TEXT,
    before TEXT, after TEXT, reason TEXT)`,
  `CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, staff_id TEXT NOT NULL, p256dh TEXT, auth TEXT, created_at TEXT, ua TEXT)`,
  `CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, staff_id TEXT, kind TEXT, channel TEXT, result TEXT, detail TEXT)`,
  `CREATE TABLE IF NOT EXISTS once_keys (key TEXT PRIMARY KEY, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS client_ops (client_id TEXT PRIMARY KEY, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS login_fails (ip TEXT PRIMARY KEY, count INTEGER, first_at TEXT)`,
  // PIN resets from the Office view. pin_cipher = the new PIN encrypted to the box's sync key (never readable here).
  `CREATE TABLE IF NOT EXISTS pin_overrides (staff_id TEXT PRIMARY KEY, pin_hash TEXT NOT NULL, pin_cipher TEXT, updated_at TEXT, updated_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS staff_seen (staff_id TEXT PRIMARY KEY, last_login TEXT, last_seen TEXT)`,
  `CREATE INDEX IF NOT EXISTS entries_day ON entries(day)`,
  `CREATE INDEX IF NOT EXISTS leave_days ON leave(start_day, end_day)`,
  `CREATE INDEX IF NOT EXISTS audit_staff ON audit(staff_id, at)`,
];

const MAX_SHIFT_MS = 16 * 60 * 60 * 1000;
const FUTURE_SLACK_MS = 2 * 60 * 1000;
export const STAFF_BACKDATE_DAYS = 14;
const MAX_CERT_B64 = 1_400_000;

const json = (v: unknown) => JSON.stringify(v);
const parse = <T,>(v: SqlVal, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};

function toEntry(r: Row): Entry {
  return {
    id: Number(r.id),
    staffId: String(r.staff_id),
    day: String(r.day),
    startAt: (r.start_at as string) || null,
    endAt: (r.end_at as string) || null,
    startGps: parse<Gps | null>(r.start_gps, null),
    endGps: parse<Gps | null>(r.end_gps, null),
    startGpsNote: (r.start_gps_note as string) || null,
    endGpsNote: (r.end_gps_note as string) || null,
    startLate: !!r.start_late,
    endLate: !!r.end_late,
    startSource: (r.start_source as string) || null,
    endSource: (r.end_source as string) || null,
    breaks: parse<BreakRec[]>(r.breaks, []),
    note: (r.note as string) || null,
    edited: !!r.edited,
    updatedAt: String(r.updated_at || ""),
  };
}

function toLeave(r: Row): Leave {
  return {
    id: Number(r.id),
    staffId: String(r.staff_id),
    type: String(r.type) as LeaveType,
    startDay: String(r.start_day),
    endDay: String(r.end_day),
    partDay: !!r.part_day,
    hours: r.hours == null ? null : Number(r.hours),
    note: String(r.note || ""),
    status: String(r.status) as LeaveStatus,
    hasCertificate: !!r.has_cert,
    decidedBy: (r.decided_by as string) || null,
    decidedAt: (r.decided_at as string) || null,
    decisionNote: (r.decision_note as string) || null,
    sm8Status: (r.sm8_status as string) || null,
    sm8Payload: (r.sm8_payload as string) || null,
    createdAt: String(r.created_at || ""),
  };
}

const LEAVE_COLS = `id, staff_id, type, start_day, end_day, part_day, hours, note, status, (cert_b64 IS NOT NULL) AS has_cert,
  decided_by, decided_at, decision_note, sm8_status, sm8_payload, created_at`;

function validGps(g: Gps | null | undefined): Gps | null {
  if (!g || typeof g.lat !== "number" || typeof g.lng !== "number") return null;
  if (!Number.isFinite(g.lat) || !Number.isFinite(g.lng) || Math.abs(g.lat) > 90 || Math.abs(g.lng) > 180) return null;
  const out: Gps = { lat: Math.round(g.lat * 1e6) / 1e6, lng: Math.round(g.lng * 1e6) / 1e6 };
  if (typeof g.acc === "number" && Number.isFinite(g.acc)) out.acc = Math.round(g.acc);
  return out;
}

export class TimesheetCore {
  constructor(private sql: SqlLike, private clock: () => Date = () => new Date()) {
    for (const q of SCHEMA) this.sql.run(q);
  }

  private now(): Date {
    return this.clock();
  }

  private audit(actor: string, staffId: string, entity: string, entityId: string | number, action: string, before: unknown, after: unknown, reason?: string) {
    this.sql.run(
      `INSERT INTO audit (at, actor, staff_id, entity, entity_id, action, before, after, reason) VALUES (?,?,?,?,?,?,?,?,?)`,
      this.now().toISOString(),
      actor,
      staffId,
      entity,
      String(entityId),
      action,
      before == null ? null : json(before),
      after == null ? null : json(after),
      reason || null,
    );
  }

  entry(staffId: string, day: string): Entry | null {
    const r = this.sql.all(`SELECT * FROM entries WHERE staff_id = ? AND day = ?`, staffId, day)[0];
    return r ? toEntry(r) : null;
  }

  /** Check in / out / breaks. Throws ValidationError (shown in red) for impossible sequences. */
  clockAction(staffId: string, input: ClockInput, actor = staffId): Entry {
    const now = this.now();
    if (input.clientId) {
      const seen = this.sql.all(`SELECT client_id FROM client_ops WHERE client_id = ?`, input.clientId)[0];
      if (seen) {
        const day = input.day || perthDay(input.at || now);
        const e = this.entry(staffId, day);
        if (e) return e;
      }
    }
    let at: string;
    let late = !!input.late;
    if (input.time) {
      const day = input.day || perthDay(now);
      try {
        at = perthInstant(day, input.time);
      } catch {
        throw new ValidationError({ time: "Enter a time like 07:30." });
      }
      late = true;
    } else {
      const parsed = input.at ? Date.parse(input.at) : now.getTime();
      if (!Number.isFinite(parsed)) throw new ValidationError({ time: "Bad time." });
      at = new Date(parsed).toISOString();
    }
    const atMs = Date.parse(at);
    if (atMs > now.getTime() + FUTURE_SLACK_MS) throw new ValidationError({ time: "That time is in the future." });
    const day = input.day || perthDay(at);
    if (perthDay(at) !== day) throw new ValidationError({ time: "The time must be on the same day." });
    if (day < addDays(perthDay(now), -STAFF_BACKDATE_DAYS) && actor === staffId) {
      throw new ValidationError({ day: `Only the last ${STAFF_BACKDATE_DAYS} days can be entered here. Ask the office.` });
    }
    // A queued (offline) action that arrives later than 2 minutes is "offline", not "entered late".
    const source = late ? "late" : input.at && now.getTime() - atMs > FUTURE_SLACK_MS ? "offline" : "app";
    const gps = validGps(input.gps);
    const gpsNote = gps ? null : (input.gpsNote || "not recorded").slice(0, 60);
    const existing = this.entry(staffId, day);
    const stamp = now.toISOString();

    if (input.action === "in") {
      if (existing?.startAt) throw new ValidationError({ action: `Already checked in at ${perthTime(existing.startAt)}.` });
      if (existing?.endAt && atMs >= Date.parse(existing.endAt)) throw new ValidationError({ time: "Start must be before the finish time." });
      if (existing) {
        this.sql.run(
          `UPDATE entries SET start_at=?, start_gps=?, start_gps_note=?, start_late=?, start_source=?, updated_at=? WHERE id=?`,
          at, gps ? json(gps) : null, gpsNote, late ? 1 : 0, source, stamp, existing.id,
        );
      } else {
        this.sql.run(
          `INSERT INTO entries (staff_id, day, start_at, start_gps, start_gps_note, start_late, start_source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
          staffId, day, at, gps ? json(gps) : null, gpsNote, late ? 1 : 0, source, stamp, stamp,
        );
      }
    } else if (input.action === "out") {
      if (!existing?.startAt) throw new ValidationError({ action: "Check in first (or enter your start time)." });
      if (existing.endAt) throw new ValidationError({ action: `Already checked out at ${perthTime(existing.endAt)}.` });
      if (atMs <= Date.parse(existing.startAt)) throw new ValidationError({ time: "Finish must be after the start time." });
      if (atMs - Date.parse(existing.startAt) > MAX_SHIFT_MS) throw new ValidationError({ time: "That is over 16 hours. Check the times or ask the office." });
      const breaks: BreakRec[] = existing.breaks.map((b) => (b.start && !b.end ? { ...b, end: at } : b));
      if (input.breakMinutes != null && String(input.breakMinutes) !== "") {
        const m = Number(input.breakMinutes);
        if (!Number.isInteger(m) || m < 0 || m > 240) throw new ValidationError({ breakMinutes: "Break minutes must be a whole number from 0 to 240." });
        if (m > 0) breaks.push({ minutes: m, ...(late ? { late: true } : {}) });
      }
      this.sql.run(
        `UPDATE entries SET end_at=?, end_gps=?, end_gps_note=?, end_late=?, end_source=?, breaks=?, updated_at=? WHERE id=?`,
        at, gps ? json(gps) : null, gpsNote, late ? 1 : 0, source, json(breaks), stamp, existing.id,
      );
    } else if (input.action === "break-start" || input.action === "break-end") {
      if (!existing?.startAt || existing.endAt) throw new ValidationError({ action: "Breaks are recorded while you are checked in." });
      const open = existing.breaks.find((b) => b.start && !b.end);
      let breaks: BreakRec[];
      if (input.action === "break-start") {
        if (open) throw new ValidationError({ action: "A break is already running." });
        if (atMs < Date.parse(existing.startAt)) throw new ValidationError({ time: "The break must be after check in." });
        breaks = [...existing.breaks, { start: at, ...(late ? { late: true } : {}) }];
      } else {
        if (!open) throw new ValidationError({ action: "No break is running." });
        if (atMs <= Date.parse(open.start!)) throw new ValidationError({ time: "The break must end after it started." });
        breaks = existing.breaks.map((b) => (b === open ? { ...b, end: at } : b));
      }
      this.sql.run(`UPDATE entries SET breaks=?, updated_at=? WHERE id=?`, json(breaks), stamp, existing.id);
    } else {
      throw new ValidationError({ action: "Unknown action." });
    }
    if (input.clientId) this.sql.run(`INSERT OR IGNORE INTO client_ops (client_id, at) VALUES (?,?)`, input.clientId, stamp);
    const saved = this.entry(staffId, day)!;
    if (actor !== staffId) this.audit(actor, staffId, "entry", saved.id, `clock-${input.action}`, existing, saved);
    return saved;
  }

  /** Office edit: times, break minutes and note. Always audited with a reason. */
  editEntry(
    actor: string,
    staffId: string,
    day: string,
    patch: { start?: string | null; end?: string | null; breakMinutes?: number | null; note?: string | null },
    reason: string,
  ): Entry | null {
    const issues: Record<string, string> = {};
    if (!reason || reason.trim().length < 3) issues.reason = "Give a reason for the change (kept in the audit trail).";
    let startAt: string | null = null;
    let endAt: string | null = null;
    try {
      startAt = patch.start ? perthInstant(day, patch.start) : null;
    } catch {
      issues.start = "Start like 07:00.";
    }
    try {
      endAt = patch.end ? perthInstant(day, patch.end) : null;
    } catch {
      issues.end = "Finish like 15:30.";
    }
    if (!startAt && endAt) issues.start = "A finish needs a start time.";
    if (startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) issues.end = "Finish must be after start.";
    if (startAt && endAt && Date.parse(endAt) - Date.parse(startAt) > MAX_SHIFT_MS) issues.end = "Over 16 hours.";
    const bm = patch.breakMinutes == null ? 0 : Number(patch.breakMinutes);
    if (!Number.isFinite(bm) || bm < 0 || bm > 300) issues.breakMinutes = "Break minutes 0–300.";
    if (startAt && endAt && bm * 60000 >= Date.parse(endAt) - Date.parse(startAt)) issues.breakMinutes = "Break is longer than the shift.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const before = this.entry(staffId, day);
    const stamp = this.now().toISOString();
    if (!startAt && !endAt) {
      if (before) {
        this.sql.run(`DELETE FROM entries WHERE id = ?`, before.id);
        this.audit(actor, staffId, "entry", before.id, "delete", before, null, reason);
      }
      return null;
    }
    const breaks: BreakRec[] = bm ? [{ minutes: bm }] : [];
    const changedStart = before?.startAt !== startAt;
    const changedEnd = before?.endAt !== endAt;
    if (before) {
      this.sql.run(
        `UPDATE entries SET start_at=?, end_at=?, breaks=?, note=?, edited=1, start_source=?, end_source=?, updated_at=? WHERE id=?`,
        startAt, endAt, json(breaks), patch.note ?? before.note, changedStart ? "office" : before.startSource, changedEnd ? (endAt ? "office" : null) : before.endSource, stamp, before.id,
      );
    } else {
      this.sql.run(
        `INSERT INTO entries (staff_id, day, start_at, end_at, breaks, note, edited, start_source, end_source, start_gps_note, end_gps_note, created_at, updated_at) VALUES (?,?,?,?,?,?,1,'office',?,?,?,?,?)`,
        staffId, day, startAt, endAt, json(breaks), patch.note || null, endAt ? "office" : null, "entered by office", endAt ? "entered by office" : null, stamp, stamp,
      );
    }
    const after = this.entry(staffId, day)!;
    this.audit(actor, staffId, "entry", after.id, before ? "edit" : "create", before, after, reason);
    return after;
  }

  entriesBetween(from: string, to: string): Entry[] {
    return this.sql.all(`SELECT * FROM entries WHERE day >= ? AND day <= ? ORDER BY day, staff_id`, from, to).map(toEntry);
  }

  /** Staff who have not checked in / out on a day. */
  openEntries(day: string): Entry[] {
    return this.sql.all(`SELECT * FROM entries WHERE day = ?`, day).map(toEntry);
  }

  // ---------- Leave ----------

  requestLeave(staffId: string, input: LeaveInput, dayHours = 7.6): Leave {
    const issues: Record<string, string> = {};
    const types: LeaveType[] = ["sick", "annual", "personal", "unpaid"];
    if (!types.includes(input.type)) issues.type = "Pick a leave type.";
    const okDay = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!okDay(input.startDay)) issues.startDay = "Pick the first day.";
    if (!okDay(input.endDay)) issues.endDay = "Pick the last day.";
    if (okDay(input.startDay) && okDay(input.endDay)) {
      if (input.endDay < input.startDay) issues.endDay = "The last day is before the first day.";
      else if (daysBetween(input.startDay, input.endDay).length > 60) issues.endDay = "60 days at most per request.";
      else if (!daysBetween(input.startDay, input.endDay).some(isWorkday)) issues.endDay = "Those dates are all weekends or public holidays.";
      const today = perthDay(this.now());
      if (input.type !== "sick" && input.startDay < addDays(today, -STAFF_BACKDATE_DAYS)) issues.startDay = "That is too far back. Ask the office.";
      if (input.type === "sick" && input.startDay < addDays(today, -STAFF_BACKDATE_DAYS)) issues.startDay = `Sick leave can be entered up to ${STAFF_BACKDATE_DAYS} days back.`;
    }
    let hours: number | null = null;
    if (input.partDay) {
      if (input.startDay !== input.endDay) issues.partDay = "Part days are for a single day.";
      hours = Number(input.hours);
      if (!Number.isFinite(hours) || hours < 0.5 || hours >= dayHours) issues.hours = `Hours between 0.5 and ${dayHours - 0.1}.`;
    }
    const note = (input.note || "").trim().slice(0, 500);
    if (input.type === "personal" && !note) issues.note = "Add a short note (who you are caring for or why).";
    if (input.certificate) {
      if (input.type !== "sick") issues.certificate = "Certificates are for sick leave.";
      else if (!/^image\/(jpeg|png|webp)$/.test(input.certificate.mime)) issues.certificate = "Attach a photo (JPEG or PNG).";
      else if ((input.certificate.base64 || "").length > MAX_CERT_B64) issues.certificate = "The photo is too large. Take it again.";
    }
    if (!issues.startDay && !issues.endDay) {
      const clash = this.sql.all(
        `SELECT id FROM leave WHERE staff_id = ? AND status IN ('approved','pending') AND start_day <= ? AND end_day >= ?`,
        staffId, input.endDay, input.startDay,
      )[0];
      if (clash) issues.startDay = "You already have leave on some of these days.";
    }
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const status: LeaveStatus = input.type === "sick" ? "approved" : "pending";
    const stamp = this.now().toISOString();
    const [{ id: lastId }] = this.sql.all(
      `INSERT INTO leave (staff_id, type, start_day, end_day, part_day, hours, note, status, cert_mime, cert_b64, decided_by, decided_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
      staffId, input.type, input.startDay, input.endDay, input.partDay ? 1 : 0, hours, note, status,
      input.certificate?.mime || null, input.certificate?.base64 || null, status === "approved" ? "auto (sick)" : null, status === "approved" ? stamp : null, stamp,
    );
    const leave = this.leave(Number(lastId))!;
    this.audit(staffId, staffId, "leave", leave.id, "request", null, { ...leave }, undefined);
    return leave;
  }

  leave(id: number): Leave | null {
    const r = this.sql.all(`SELECT ${LEAVE_COLS} FROM leave WHERE id = ?`, id)[0];
    return r ? toLeave(r) : null;
  }

  certificate(id: number): { mime: string; base64: string } | null {
    const r = this.sql.all(`SELECT cert_mime, cert_b64 FROM leave WHERE id = ?`, id)[0];
    return r?.cert_b64 ? { mime: String(r.cert_mime), base64: String(r.cert_b64) } : null;
  }

  decideLeave(id: number, actor: string, decision: "approved" | "declined", note?: string): Leave {
    const before = this.leave(id);
    if (!before) throw new ValidationError({ id: "Leave request not found." });
    if (before.status !== "pending") throw new ValidationError({ decision: `Already ${before.status}.` });
    if (decision === "declined" && !(note || "").trim()) throw new ValidationError({ note: "Give a reason when declining." });
    this.sql.run(`UPDATE leave SET status=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?`, decision, actor, this.now().toISOString(), (note || "").trim() || null, id);
    const after = this.leave(id)!;
    this.audit(actor, before.staffId, "leave", id, decision, before, after, note);
    return after;
  }

  cancelLeave(id: number, actor: string, isAdmin: boolean, reason?: string): Leave {
    const before = this.leave(id);
    if (!before || (!isAdmin && before.staffId !== actor)) throw new ValidationError({ id: "Leave request not found." });
    if (before.status === "cancelled" || before.status === "declined") throw new ValidationError({ id: `Already ${before.status}.` });
    if (!isAdmin && before.status === "approved" && before.type !== "sick") throw new ValidationError({ id: "Approved leave can only be cancelled by the office." });
    this.sql.run(`UPDATE leave SET status='cancelled', decided_by=?, decided_at=? WHERE id=?`, actor, this.now().toISOString(), id);
    const after = this.leave(id)!;
    this.audit(actor, before.staffId, "leave", id, "cancel", before, after, reason);
    return after;
  }

  setLeaveSm8(id: number, status: string, payload: unknown): void {
    this.sql.run(`UPDATE leave SET sm8_status=?, sm8_payload=? WHERE id=?`, status, json(payload), id);
  }

  listLeave(filter: { staffId?: string; status?: LeaveStatus[]; from?: string; to?: string } = {}): Leave[] {
    const where: string[] = [];
    const p: SqlVal[] = [];
    if (filter.staffId) (where.push("staff_id = ?"), p.push(filter.staffId));
    if (filter.status?.length) (where.push(`status IN (${filter.status.map(() => "?").join(",")})`), p.push(...filter.status));
    if (filter.to) (where.push("start_day <= ?"), p.push(filter.to));
    if (filter.from) (where.push("end_day >= ?"), p.push(filter.from));
    return this.sql.all(`SELECT ${LEAVE_COLS} FROM leave ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY start_day DESC, id DESC LIMIT 200`, ...p).map(toLeave);
  }

  auditFor(from: string, to: string): AuditRow[] {
    return this.sql
      .all(`SELECT * FROM audit WHERE at >= ? AND at <= ? ORDER BY id DESC LIMIT 500`, `${from}T00:00:00.000Z`, `${addDays(to, 1)}T23:59:59.999Z`)
      .map((r) => ({
        id: Number(r.id),
        at: String(r.at),
        actor: String(r.actor),
        staffId: String(r.staff_id),
        entity: String(r.entity),
        entityId: String(r.entity_id),
        action: String(r.action),
        before: (r.before as string) || null,
        after: (r.after as string) || null,
        reason: (r.reason as string) || null,
      }));
  }

  // ---------- Push subscriptions, notification log, run-once keys, login throttle ----------

  saveSub(staffId: string, sub: { endpoint: string; p256dh: string; auth: string }, ua?: string): void {
    if (!/^https:\/\//.test(sub.endpoint) || !sub.p256dh || !sub.auth) throw new ValidationError({ subscription: "Bad push subscription." });
    this.sql.run(
      `INSERT INTO push_subs (endpoint, staff_id, p256dh, auth, created_at, ua) VALUES (?,?,?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET staff_id=excluded.staff_id, p256dh=excluded.p256dh, auth=excluded.auth, ua=excluded.ua`,
      sub.endpoint, staffId, sub.p256dh, sub.auth, this.now().toISOString(), (ua || "").slice(0, 120),
    );
  }

  deleteSub(endpoint: string): void {
    this.sql.run(`DELETE FROM push_subs WHERE endpoint = ?`, endpoint);
  }

  subsFor(staffIds: string[]): PushSub[] {
    if (!staffIds.length) return [];
    return this.sql
      .all(`SELECT * FROM push_subs WHERE staff_id IN (${staffIds.map(() => "?").join(",")})`, ...staffIds)
      .map((r) => ({ staffId: String(r.staff_id), endpoint: String(r.endpoint), p256dh: String(r.p256dh), auth: String(r.auth), createdAt: String(r.created_at), ua: (r.ua as string) || null }));
  }

  logNotification(staffId: string, kind: string, channel: string, result: string, detail?: string): void {
    this.sql.run(`INSERT INTO notifications (at, staff_id, kind, channel, result, detail) VALUES (?,?,?,?,?,?)`, this.now().toISOString(), staffId, kind, channel, result, (detail || "").slice(0, 300));
  }

  notifications(limit = 50): { at: string; staffId: string; kind: string; channel: string; result: string; detail: string }[] {
    return this.sql.all(`SELECT * FROM notifications ORDER BY id DESC LIMIT ?`, limit).map((r) => ({
      at: String(r.at),
      staffId: String(r.staff_id),
      kind: String(r.kind),
      channel: String(r.channel),
      result: String(r.result),
      detail: String(r.detail || ""),
    }));
  }

  /** True the first time a key is claimed (cron dedupe). */
  once(key: string): boolean {
    return this.sql.run(`INSERT OR IGNORE INTO once_keys (key, at) VALUES (?,?)`, key, this.now().toISOString()).changes > 0;
  }

  /** Login throttle: 8 wrong PINs from one address in 15 minutes locks that address for the rest of the window. */
  loginAllowed(ip: string): boolean {
    const r = this.sql.all(`SELECT count, first_at FROM login_fails WHERE ip = ?`, ip)[0];
    if (!r) return true;
    if (this.now().getTime() - Date.parse(String(r.first_at)) > 15 * 60 * 1000) {
      this.sql.run(`DELETE FROM login_fails WHERE ip = ?`, ip);
      return true;
    }
    return Number(r.count) < 8;
  }

  loginFailed(ip: string): void {
    this.sql.run(
      `INSERT INTO login_fails (ip, count, first_at) VALUES (?, 1, ?) ON CONFLICT(ip) DO UPDATE SET count = count + 1`,
      ip, this.now().toISOString(),
    );
  }

  loginOk(ip: string): void {
    this.sql.run(`DELETE FROM login_fails WHERE ip = ?`, ip);
  }

  // ---- PIN resets and sign-in status ----

  setPinOverride(staffId: string, pinHash: string, cipher: string | null, actor: string): { updatedAt: string } {
    const at = this.now().toISOString();
    this.sql.run(
      `INSERT INTO pin_overrides (staff_id, pin_hash, pin_cipher, updated_at, updated_by) VALUES (?,?,?,?,?)
       ON CONFLICT(staff_id) DO UPDATE SET pin_hash=excluded.pin_hash, pin_cipher=excluded.pin_cipher, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
      staffId, pinHash, cipher, at, actor,
    );
    this.audit(actor, staffId, "pin", staffId, "reset", null, null, "PIN reset from the Office view");
    return { updatedAt: at };
  }

  pinOverrides(): { staffId: string; pinHash: string; updatedAt: string }[] {
    return this.sql.all(`SELECT staff_id, pin_hash, updated_at FROM pin_overrides`).map((r) => ({ staffId: String(r.staff_id), pinHash: String(r.pin_hash), updatedAt: String(r.updated_at) }));
  }

  pinCiphers(): { staffId: string; cipher: string; updatedAt: string; updatedBy: string }[] {
    return this.sql
      .all(`SELECT staff_id, pin_cipher, updated_at, updated_by FROM pin_overrides WHERE pin_cipher IS NOT NULL`)
      .map((r) => ({ staffId: String(r.staff_id), cipher: String(r.pin_cipher), updatedAt: String(r.updated_at), updatedBy: String(r.updated_by || "") }));
  }

  markLogin(staffId: string): void {
    const at = this.now().toISOString();
    this.sql.run(`INSERT INTO staff_seen (staff_id, last_login, last_seen) VALUES (?,?,?) ON CONFLICT(staff_id) DO UPDATE SET last_login=excluded.last_login, last_seen=excluded.last_seen`, staffId, at, at);
  }

  /** Updates at most every 10 minutes per person. */
  markSeen(staffId: string): void {
    const at = this.now();
    const cutoff = new Date(at.getTime() - 10 * 60 * 1000).toISOString();
    this.sql.run(`UPDATE staff_seen SET last_seen = ? WHERE staff_id = ? AND (last_seen IS NULL OR last_seen < ?)`, at.toISOString(), staffId, cutoff);
  }

  staffStatus(staffIds: string[]): { staffId: string; lastLogin: string | null; lastSeen: string | null; pinChangedAt: string | null; devices: number; lastCheckIn: string | null }[] {
    return staffIds.map((id) => {
      const seen = this.sql.all(`SELECT last_login, last_seen FROM staff_seen WHERE staff_id = ?`, id)[0];
      const pin = this.sql.all(`SELECT updated_at FROM pin_overrides WHERE staff_id = ?`, id)[0];
      const devices = Number(this.sql.all(`SELECT COUNT(*) AS n FROM push_subs WHERE staff_id = ?`, id)[0]?.n || 0);
      const last = this.sql.all(`SELECT MAX(start_at) AS s FROM entries WHERE staff_id = ? AND start_at IS NOT NULL`, id)[0];
      return {
        staffId: id,
        lastLogin: seen?.last_login ? String(seen.last_login) : null,
        lastSeen: seen?.last_seen ? String(seen.last_seen) : null,
        pinChangedAt: pin?.updated_at ? String(pin.updated_at) : null,
        devices,
        lastCheckIn: last?.s ? String(last.s) : null,
      };
    });
  }
}
