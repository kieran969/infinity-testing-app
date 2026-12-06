import type { SqlLike } from "@/lib/timesheets/core";
import { ValidationError } from "@/lib/timesheets/types";
import { DEFAULT_TECH_SETTINGS, TECH_FEATURES, type Checkin, type TechLog, type TechSettings } from "./types";

/**
 * Tech tools state in the TimesheetStore Durable Object ("tech.<method>"). ServiceM8 stays the master record:
 * this only keeps the switches, the result of every action by clientId (so offline replays never duplicate),
 * open check-ins (for the forgotten check-out reminders) and an audit log.
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS tech_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tech_results (client_id TEXT PRIMARY KEY, kind TEXT, job_uuid TEXT, staff_id TEXT, result TEXT NOT NULL, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS tech_checkins (activity_uuid TEXT PRIMARY KEY, client_id TEXT, staff_id TEXT NOT NULL, staff_name TEXT, job_uuid TEXT NOT NULL, job_number TEXT, start_at TEXT NOT NULL, end_at TEXT, closed_by TEXT, reminded_at TEXT, reminders INTEGER DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS tech_checkins_open ON tech_checkins (staff_id, end_at)`,
  `CREATE TABLE IF NOT EXISTS tech_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, staff_id TEXT, job_uuid TEXT, job_number TEXT, kind TEXT, ok INTEGER, mode TEXT, detail TEXT)`,
];

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));
const PERTH_MS = 8 * 3600_000;

export class TechCore {
  constructor(private sql: SqlLike, private clock: () => Date = () => new Date()) {
    for (const q of SCHEMA) this.sql.run(q);
  }
  private now(): string {
    return this.clock().toISOString();
  }

  getSettings(): TechSettings {
    const row = this.sql.all(`SELECT value FROM tech_settings WHERE key='settings'`)[0];
    const saved = row ? (JSON.parse(str(row.value)) as Partial<TechSettings>) : {};
    return { ...DEFAULT_TECH_SETTINGS, ...saved, features: { ...DEFAULT_TECH_SETTINGS.features, ...(saved.features || {}) } };
  }
  saveSettings(input: Partial<TechSettings>): TechSettings {
    const cur = this.getSettings();
    const features = { ...cur.features };
    for (const f of TECH_FEATURES) if (input.features && typeof input.features[f] === "boolean") features[f] = input.features[f];
    const allowJobs = input.allowJobs == null ? cur.allowJobs : [...new Set(input.allowJobs.map((j) => String(j).replace(/^#/, "").trim()).filter((j) => /^[A-Za-z0-9-]{1,20}$/.test(j)))].slice(0, 50);
    const num = (v: unknown, d: number, min: number, max: number) => {
      const n = Number(v);
      return v == null || !Number.isFinite(n) ? d : Math.min(max, Math.max(min, Math.round(n)));
    };
    const next: TechSettings = {
      features,
      allowJobs,
      allJobs: input.allJobs == null ? cur.allJobs : Boolean(input.allJobs),
      remindAfterHours: num(input.remindAfterHours, cur.remindAfterHours, 1, 16),
      remindFromHour: num(input.remindFromHour, cur.remindFromHour, 12, 21),
      remindEveryMin: num(input.remindEveryMin, cur.remindEveryMin, 30, 240),
    };
    this.sql.run(`INSERT OR REPLACE INTO tech_settings (key, value) VALUES ('settings', ?)`, JSON.stringify(next));
    return next;
  }

  /** Small key/value store for the ServiceM8 text (OAuth) connection: encrypted tokens, CSRF states, status. Never holds plain secrets. */
  kvGet(key: string): string | null {
    const r = this.sql.all(`SELECT value FROM tech_settings WHERE key=?`, `kv:${key}`)[0];
    return r ? str(r.value) : null;
  }
  kvSet(key: string, value: string): void {
    this.sql.run(`INSERT OR REPLACE INTO tech_settings (key, value) VALUES (?, ?)`, `kv:${key}`, value);
  }
  kvDel(key: string): void {
    this.sql.run(`DELETE FROM tech_settings WHERE key=?`, `kv:${key}`);
  }
  /** One-time CSRF state for the OAuth round trip: valid 10 minutes, single use. */
  oauthStateNew(nonce: string, data: string): void {
    for (const r of this.sql.all(`SELECT key, value FROM tech_settings WHERE key LIKE 'kv:oauth_state:%'`)) {
      try {
        if (Date.parse(String((JSON.parse(str(r.value)) as { at: string }).at)) < this.clock().getTime() - 10 * 60_000) this.sql.run(`DELETE FROM tech_settings WHERE key=?`, str(r.key));
      } catch {
        this.sql.run(`DELETE FROM tech_settings WHERE key=?`, str(r.key));
      }
    }
    this.kvSet(`oauth_state:${nonce}`, JSON.stringify({ at: this.now(), data }));
  }
  oauthStateTake(nonce: string): string | null {
    const raw = this.kvGet(`oauth_state:${nonce}`);
    if (!raw) return null;
    this.kvDel(`oauth_state:${nonce}`);
    try {
      const v = JSON.parse(raw) as { at: string; data: string };
      return Date.parse(v.at) >= this.clock().getTime() - 10 * 60_000 ? v.data : null;
    } catch {
      return null;
    }
  }

  /** The stored result of an earlier try of the same action, if any. */
  getResult(clientId: string): Record<string, unknown> | null {
    const r = this.sql.all(`SELECT result FROM tech_results WHERE client_id=?`, clientId)[0];
    return r ? (JSON.parse(str(r.result)) as Record<string, unknown>) : null;
  }
  saveResult(clientId: string, kind: string, jobUuid: string, staffId: string, result: Record<string, unknown>): void {
    this.sql.run(`INSERT OR REPLACE INTO tech_results (client_id, kind, job_uuid, staff_id, result, at) VALUES (?,?,?,?,?,?)`, clientId, kind, jobUuid, staffId, JSON.stringify(result), this.now());
  }

  private checkin(r: Row): Checkin {
    return {
      activityUuid: str(r.activity_uuid), clientId: str(r.client_id), staffId: str(r.staff_id), staffName: str(r.staff_name), jobUuid: str(r.job_uuid), jobNumber: str(r.job_number),
      startAt: str(r.start_at), endAt: r.end_at ? str(r.end_at) : null, closedBy: r.closed_by ? str(r.closed_by) : null, remindedAt: r.reminded_at ? str(r.reminded_at) : null, reminders: Number(r.reminders || 0),
    };
  }
  openCheckins(staffId?: string): Checkin[] {
    const rows = staffId
      ? this.sql.all(`SELECT * FROM tech_checkins WHERE staff_id=? AND end_at IS NULL ORDER BY start_at DESC`, staffId)
      : this.sql.all(`SELECT * FROM tech_checkins WHERE end_at IS NULL ORDER BY start_at`);
    return rows.map((r) => this.checkin(r));
  }
  getCheckin(activityUuid: string): Checkin | null {
    const r = this.sql.all(`SELECT * FROM tech_checkins WHERE activity_uuid=?`, activityUuid)[0];
    return r ? this.checkin(r) : null;
  }
  recentCheckins(opts: { jobUuid?: string; staffId?: string; limit?: number } = {}): Checkin[] {
    const where: string[] = [];
    const p: string[] = [];
    if (opts.jobUuid) (where.push("job_uuid=?"), p.push(opts.jobUuid));
    if (opts.staffId) (where.push("staff_id=?"), p.push(opts.staffId));
    return this.sql.all(`SELECT * FROM tech_checkins ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY start_at DESC LIMIT ?`, ...p, opts.limit || 50).map((r) => this.checkin(r));
  }
  saveCheckin(c: Omit<Checkin, "remindedAt" | "reminders" | "endAt" | "closedBy">): Checkin {
    if (!c.activityUuid || !c.staffId || !c.jobUuid || !c.startAt) throw new ValidationError({ checkin: "Missing check-in details." });
    this.sql.run(
      `INSERT OR IGNORE INTO tech_checkins (activity_uuid, client_id, staff_id, staff_name, job_uuid, job_number, start_at) VALUES (?,?,?,?,?,?,?)`,
      c.activityUuid, c.clientId, c.staffId, c.staffName, c.jobUuid, c.jobNumber, c.startAt,
    );
    return this.getCheckin(c.activityUuid)!;
  }
  closeCheckin(activityUuid: string, endAt: string, by: string): Checkin | null {
    this.sql.run(`UPDATE tech_checkins SET end_at=?, closed_by=? WHERE activity_uuid=? AND end_at IS NULL`, endAt, by, activityUuid);
    return this.getCheckin(activityUuid);
  }
  markReminded(activityUuid: string, at = this.now()): void {
    this.sql.run(`UPDATE tech_checkins SET reminded_at=?, reminders=reminders+1 WHERE activity_uuid=?`, at, activityUuid);
  }

  /**
   * Open check-ins that need a "you're still checked in" push now. Never closes anything (the office wants no auto-close).
   * Due when on site for remindAfterHours, or it's past remindFromHour (Perth) on the day of check-in, or any time on a
   * later day; repeats every remindEveryMin; nothing between 22:00 and 06:00 Perth.
   */
  dueReminders(when: Date | string = this.clock()): Checkin[] {
    const t = new Date(when).getTime();
    const s = this.getSettings();
    const perth = new Date(t + PERTH_MS);
    const hour = perth.getUTCHours();
    if (hour < 6 || hour >= 22) return [];
    const today = perth.toISOString().slice(0, 10);
    return this.openCheckins().filter((c) => {
      const start = Date.parse(c.startAt);
      if (Number.isNaN(start)) return false;
      const startDay = new Date(start + PERTH_MS).toISOString().slice(0, 10);
      const due = t - start >= s.remindAfterHours * 3600_000 || startDay < today || hour >= s.remindFromHour;
      if (!due) return false;
      if (c.remindedAt && t - Date.parse(c.remindedAt) < (s.remindEveryMin - 2) * 60_000) return false;
      return true;
    });
  }

  log(input: Omit<TechLog, "id" | "at"> & { at?: string }): void {
    this.sql.run(
      `INSERT INTO tech_log (at, staff_id, job_uuid, job_number, kind, ok, mode, detail) VALUES (?,?,?,?,?,?,?,?)`,
      input.at || this.now(), input.staffId, input.jobUuid, input.jobNumber, input.kind, input.ok ? 1 : 0, input.mode, input.detail.slice(0, 600),
    );
    this.sql.run(`DELETE FROM tech_log WHERE id <= (SELECT MAX(id) - 3000 FROM tech_log)`);
  }
  listLog(opts: { jobUuid?: string; limit?: number; failedOnly?: boolean } = {}): TechLog[] {
    const where: string[] = [];
    const p: string[] = [];
    if (opts.jobUuid) (where.push("job_uuid=?"), p.push(opts.jobUuid));
    if (opts.failedOnly) where.push("ok=0");
    return this.sql
      .all(`SELECT * FROM tech_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`, ...p, Math.min(500, opts.limit || 100))
      .map((r) => ({ id: Number(r.id), at: str(r.at), staffId: str(r.staff_id), jobUuid: str(r.job_uuid), jobNumber: str(r.job_number), kind: str(r.kind), ok: Number(r.ok) === 1, mode: str(r.mode), detail: str(r.detail) }));
  }
}
