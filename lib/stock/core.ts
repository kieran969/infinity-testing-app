import type { SqlLike, Row, SqlVal } from "@/lib/timesheets/core";
import { ValidationError } from "@/lib/timesheets/types";
import { addDays, perthDay, weekStart } from "@/lib/timesheets/time";
import { SUGGESTED_VAN_KIT } from "@/config/stock/van-kit";
import { DEFAULT_JOB_KITS, type JobKit } from "@/config/stock/job-kits";
import { parseCsv, toCsv } from "./csv";
import { VAN_CHECKLIST } from "./types";
import type {
  CheckState, CountLine, CountRecord, Item, Location, LocationKind, Order, OrderLine, OrderStatus, ParRow, Pending, PendingStatus,
  ReminderKind, RestockReminder, RestockSettings, StockSettings, Stockout, Supplier, Tool, ToolCheck, Transfer, VanCheck,
} from "./types";

/**
 * Van and workshop stock, stored in the TimesheetStore Durable Object ("stock.<method>"), never in git.
 * Levels move only through stock_moves (count, used, transfer, receive, sm8, adjust), so expected stock at a count
 * = last count + transfers/receipts in − confirmed usage − adjustments, and the count variance is shrinkage.
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS stock_locations (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, staff_id TEXT, archived INTEGER DEFAULT 0, address TEXT DEFAULT '', created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_items (id TEXT PRIMARY KEY, sku TEXT DEFAULT '', description TEXT NOT NULL, unit TEXT DEFAULT 'each', category TEXT DEFAULT '', brand TEXT DEFAULT '', supplier TEXT DEFAULT '', price REAL, price_source TEXT DEFAULT '', source TEXT NOT NULL, active INTEGER DEFAULT 1, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_pars (location_id TEXT NOT NULL, item_id TEXT NOT NULL, min REAL DEFAULT 0, target REAL DEFAULT 0, bin TEXT DEFAULT '', suggested INTEGER DEFAULT 0, PRIMARY KEY (location_id, item_id))`,
  `CREATE TABLE IF NOT EXISTS stock_levels (location_id TEXT NOT NULL, item_id TEXT NOT NULL, qty REAL DEFAULT 0, counted_at TEXT, PRIMARY KEY (location_id, item_id))`,
  `CREATE TABLE IF NOT EXISTS stock_moves (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, location_id TEXT NOT NULL, item_id TEXT NOT NULL, delta REAL NOT NULL, kind TEXT NOT NULL, ref TEXT DEFAULT '', actor TEXT DEFAULT '', note TEXT DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS stock_moves_loc ON stock_moves (location_id, at)`,
  `CREATE TABLE IF NOT EXISTS stock_client_ids (client_id TEXT PRIMARY KEY, result TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_counts (id TEXT PRIMARY KEY, location_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT, signed_name TEXT, lines TEXT, variance_qty REAL, missing_value REAL, net_value REAL, baseline INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS stock_transfers (id TEXT PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL, status TEXT NOT NULL, lines TEXT, note TEXT DEFAULT '', created_at TEXT, created_by TEXT, confirmed_at TEXT, confirmed_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_pending (id TEXT PRIMARY KEY, job_uuid TEXT, job_number TEXT, staff_id TEXT, location_id TEXT, item_id TEXT, name TEXT, code TEXT, key TEXT, qty REAL, at TEXT, status TEXT, decided_by TEXT, decided_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_map (key TEXT PRIMARY KEY, item_id TEXT NOT NULL, by TEXT, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_orders (id TEXT PRIMARY KEY, po TEXT UNIQUE NOT NULL, supplier TEXT NOT NULL, status TEXT NOT NULL, delivery TEXT DEFAULT '', notes TEXT DEFAULT '', created_at TEXT, created_by TEXT, sent_at TEXT, received_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_order_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, item_id TEXT, sku TEXT, description TEXT, unit TEXT, qty REAL, price REAL, received_qty REAL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS stock_suppliers (name TEXT PRIMARY KEY, email TEXT DEFAULT '', account TEXT DEFAULT '', phone TEXT DEFAULT '', notes TEXT DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS stock_settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_photos (id TEXT PRIMARY KEY, mime TEXT, b64 TEXT, at TEXT, actor TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_tools (id TEXT PRIMARY KEY, name TEXT NOT NULL, serial TEXT DEFAULT '', category TEXT DEFAULT '', value REAL, location_id TEXT, staff_id TEXT, photo_id TEXT, status TEXT DEFAULT 'active', notes TEXT DEFAULT '', last_checked_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_tool_moves (id INTEGER PRIMARY KEY AUTOINCREMENT, tool_id TEXT, at TEXT, from_loc TEXT, to_loc TEXT, from_staff TEXT, to_staff TEXT, actor TEXT, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_tool_checks (id TEXT PRIMARY KEY, location_id TEXT, month TEXT, at TEXT, actor TEXT, signed_name TEXT, lines TEXT, missing INTEGER)`,
  `CREATE TABLE IF NOT EXISTS stock_van_checks (id TEXT PRIMARY KEY, location_id TEXT, month TEXT, at TEXT, actor TEXT, signed_name TEXT, photos TEXT, checklist TEXT, notes TEXT, fails INTEGER)`,
  `CREATE TABLE IF NOT EXISTS stock_reminders (id TEXT PRIMARY KEY, location_id TEXT NOT NULL, item_id TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT, created_by TEXT, note TEXT DEFAULT '', paused_until TEXT, order_po TEXT, resolved_at TEXT, resolved_by TEXT, resolved_qty REAL)`,
  `CREATE INDEX IF NOT EXISTS stock_reminders_open ON stock_reminders (status, location_id, item_id)`,
  `CREATE TABLE IF NOT EXISTS stock_reminder_sends (staff_id TEXT PRIMARY KEY, last_at TEXT, ids TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_stockouts (id TEXT PRIMARY KEY, at TEXT, location_id TEXT, staff_id TEXT, item_id TEXT, item_text TEXT, job_number TEXT, kind TEXT, minutes REAL, note TEXT)`,
];

export const WORKSHOP_ID = "workshop";
/** Infinity's vehicles (drivers assigned later in Office → Stock → Vans). Seeded once, with the suggested kit. */
export const SEED_VEHICLES = ["Hiace", "iLoad", "Transit", "Isuzu truck", "Hilux workmate"];
export const MAX_PHOTO_B64 = 1_400_000;
const DEFAULT_SETTINGS: StockSettings = { reminder: { enabled: false, weekday: 4, hour: 14 }, morningPickList: { enabled: false }, workshopAddress: "", poPrefix: "INF-PO-" };

export const DEFAULT_RESTOCK: RestockSettings = { enabled: true, intervalHours: 2, startHour: 7, endHour: 17, days: [0, 1, 2, 3, 4], skipHolidays: true, notifyDriver: true, office: null, orderPauseDays: 3 };
/** Statuses that still need someone: open, or ordered (paused until a date). */
const ACTIVE = ["open", "ordered"];

const num = (v: SqlVal | undefined): number => (v == null || v === "" ? 0 : Number(v));
const numOrNull = (v: SqlVal | undefined): number | null => (v == null || v === "" ? null : Number(v));
const str = (v: SqlVal | undefined): string => (v == null ? "" : String(v));
const round2 = (n: number) => Math.round(n * 100) / 100;
export const normKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slug = (s: string) => normKey(s).replace(/ /g, "-").slice(0, 40) || "x";

export function hashId(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x12345678;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}

/** Qty needed to bring a level back to target, or 0 when it is at/above min. Unknown level (never counted) counts as 0. */
/** "Hits or drops below min" triggers a restock (min 0 = never). */
export function needToTarget(qty: number | null, min: number, target: number): number {
  const have = qty ?? 0;
  if (min <= 0 || have > min) return 0;
  return Math.max(0, Math.round((target - have) * 100) / 100);
}

/** Pack size in a unit text: "500 bag", "1,000 pack", "each (clip; sold in bags of 500)" → 500. 0 = not a pack. */
export function packSize(unit: string): number {
  const m = unit.match(/^(\d[\d,]*)\s*(bag|pack|box|pk|pcs)\b/i) || unit.match(/\b(?:bags?|packs?|box(?:es)?|lots?)\s+of\s+(\d[\d,]*)/i);
  return m ? Number(m[1].replace(/,/g, "")) : 0;
}
const PER_EACH = "per each (from pack price)";

export type CatalogueRow = { supplier: string; sku: string; description: string; brand?: string; category?: string; unit?: string; price?: number | null; priceSource?: string };
export type MorningSetting = { enabled: boolean };
export type CountInput = { locationId: string; counts: { itemId: string; qty: number }[]; signedName: string; clientId?: string; at?: string };
export type AdjustInput = { locationId: string; itemId: string; qty: number; kind: "used" | "found" | "adjust"; jobNumber?: string; note?: string; clientId?: string; at?: string };
export type OrderLineInput = { itemId: string; qty: number; supplier?: string; price?: number | null };
export type UsageLine = { uuid: string; jobUuid: string; jobNumber: string; staffId: string | null; name: string; code: string; qty: number; at: string };

export class StockCore {
  constructor(private sql: SqlLike, private clock: () => Date = () => new Date()) {
    for (const q of SCHEMA) this.sql.run(q);
    if (!this.sql.all(`SELECT id FROM stock_locations WHERE id=?`, WORKSHOP_ID).length) {
      this.sql.run(`INSERT INTO stock_locations (id, name, kind, staff_id, archived, address, created_at) VALUES (?,?,?,?,?,?,?)`, WORKSHOP_ID, "Workshop", "workshop", null, 0, "", this.now());
    }
    if (!this.sql.all(`SELECT key FROM stock_settings WHERE key='seed:vehicles-v1'`).length) {
      for (const name of SEED_VEHICLES) {
        const id = `van-${slug(name)}`;
        if (this.sql.all(`SELECT id FROM stock_locations WHERE id=? OR lower(name)=?`, id, name.toLowerCase()).length) continue;
        this.sql.run(`INSERT INTO stock_locations (id, name, kind, staff_id, archived, address, created_at) VALUES (?,?,?,?,?,?,?)`, id, name, "van", null, 0, "", this.now());
        this.applyKit(id);
      }
      this.sql.run(`INSERT INTO stock_settings (key, value) VALUES ('seed:vehicles-v1', ?)`, JSON.stringify(this.now()));
    }
  }

  private now(): string {
    return this.clock().toISOString();
  }
  private id(prefix: string): string {
    return `${prefix}-${this.clock().getTime().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }
  /** Offline queue items carry a client id; a repeat returns the first result. */
  private once<T>(clientId: string | undefined, fn: () => T): T {
    if (!clientId) return fn();
    const prev = this.sql.all(`SELECT result FROM stock_client_ids WHERE client_id=?`, clientId)[0];
    if (prev) return { ...(JSON.parse(str(prev.result)) as object), duplicate: true } as T;
    const out = fn();
    this.sql.run(`INSERT INTO stock_client_ids (client_id, result, at) VALUES (?,?,?)`, clientId, JSON.stringify(out ?? {}), this.now());
    return out;
  }

  // ---------- settings ----------
  getSettings(): StockSettings {
    const rows = this.sql.all(`SELECT key, value FROM stock_settings WHERE key IN ('reminder','morningPickList','workshopAddress','poPrefix')`);
    const s: StockSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    for (const r of rows) {
      const v = JSON.parse(str(r.value));
      if (r.key === "reminder") s.reminder = { ...s.reminder, ...v };
      else if (r.key === "morningPickList") s.morningPickList = { enabled: Boolean(v?.enabled) };
      else (s as unknown as Record<string, unknown>)[String(r.key)] = v;
    }
    return s;
  }
  saveSettings(input: Partial<StockSettings>): StockSettings {
    const issues: Record<string, string> = {};
    if (input.reminder) {
      const r = input.reminder;
      if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 4) issues.weekday = "Pick Monday to Friday.";
      if (![7, 14, 18].includes(r.hour)) issues.hour = "Pick 7 am, 2 pm or 6 pm.";
    }
    if (input.poPrefix != null && !/^[A-Z0-9-]{2,12}$/.test(input.poPrefix)) issues.poPrefix = "Letters, digits and - only.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const cur = this.getSettings();
    const next = {
      ...cur, ...input,
      reminder: { ...cur.reminder, ...(input.reminder || {}), enabled: Boolean((input.reminder || cur.reminder).enabled) },
      morningPickList: { enabled: Boolean((input.morningPickList || cur.morningPickList).enabled) },
    };
    for (const k of ["reminder", "morningPickList", "workshopAddress", "poPrefix"] as const) this.sql.run(`INSERT OR REPLACE INTO stock_settings (key, value) VALUES (?,?)`, k, JSON.stringify(next[k]));
    this.sql.run(`UPDATE stock_locations SET address=? WHERE id=?`, next.workshopAddress, WORKSHOP_ID);
    return next;
  }
  /** Run-once flag for cron jobs. Returns true the first time for a key. */
  onceFlag(key: string): boolean {
    const k = `once:${key}`;
    if (this.sql.all(`SELECT key FROM stock_settings WHERE key=?`, k).length) return false;
    this.sql.run(`INSERT INTO stock_settings (key, value) VALUES (?,?)`, k, JSON.stringify(this.now()));
    return true;
  }
  getCursor(name: string): string | null {
    const r = this.sql.all(`SELECT value FROM stock_settings WHERE key=?`, `cursor:${name}`)[0];
    return r ? (JSON.parse(str(r.value)) as string) : null;
  }
  setCursor(name: string, value: string): void {
    this.sql.run(`INSERT OR REPLACE INTO stock_settings (key, value) VALUES (?,?)`, `cursor:${name}`, JSON.stringify(value));
  }

  // ---------- locations ----------
  private loc(r: Row): Location {
    return { id: str(r.id), name: str(r.name), kind: str(r.kind) as LocationKind, staffId: r.staff_id ? str(r.staff_id) : null, archived: num(r.archived) === 1, address: str(r.address) };
  }
  listLocations(includeArchived = false): Location[] {
    return this.sql.all(`SELECT * FROM stock_locations ${includeArchived ? "" : "WHERE archived=0"} ORDER BY kind DESC, name`).map((r) => this.loc(r));
  }
  getLocation(id: string): Location {
    const r = this.sql.all(`SELECT * FROM stock_locations WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Location not found."), { status: 404 });
    return this.loc(r);
  }
  vanFor(staffId: string): Location | null {
    const r = this.sql.all(`SELECT * FROM stock_locations WHERE staff_id=? AND kind='van' AND archived=0 ORDER BY name LIMIT 1`, staffId)[0];
    return r ? this.loc(r) : null;
  }
  saveLocation(input: { id?: string; name: string; staffId?: string | null; archived?: boolean; address?: string; applyKit?: boolean }): Location {
    const name = (input.name || "").trim();
    if (!name || name.length > 60) throw new ValidationError({ name: "Give the van a name (up to 60 characters)." });
    const staffId = input.staffId || null;
    if (input.id) {
      const cur = this.getLocation(input.id);
      if (cur.kind === "workshop" && input.archived) throw new ValidationError({ archived: "The Workshop can't be archived." });
      if (staffId) this.sql.run(`UPDATE stock_locations SET staff_id=NULL WHERE staff_id=? AND id<>?`, staffId, input.id);
      this.sql.run(
        `UPDATE stock_locations SET name=?, staff_id=?, archived=?, address=? WHERE id=?`,
        name, cur.kind === "workshop" ? null : staffId, input.archived ? 1 : 0, input.address ?? cur.address, input.id,
      );
      return this.getLocation(input.id);
    }
    const id = `van-${slug(name)}-${hashId(name + this.now()).slice(0, 4)}`;
    if (staffId) this.sql.run(`UPDATE stock_locations SET staff_id=NULL WHERE staff_id=?`, staffId);
    this.sql.run(`INSERT INTO stock_locations (id, name, kind, staff_id, archived, address, created_at) VALUES (?,?,?,?,?,?,?)`, id, name, "van", staffId, 0, input.address || "", this.now());
    if (input.applyKit !== false) this.applyKit(id);
    return this.getLocation(id);
  }

  // ---------- items ----------
  private item(r: Row): Item {
    return {
      id: str(r.id), sku: str(r.sku), description: str(r.description), unit: str(r.unit) || "each", category: str(r.category), brand: str(r.brand),
      supplier: str(r.supplier), price: numOrNull(r.price), priceSource: str(r.price_source), source: str(r.source) as Item["source"], active: num(r.active) === 1,
    };
  }
  getItem(id: string): Item {
    const r = this.sql.all(`SELECT * FROM stock_items WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Item not found."), { status: 404 });
    return this.item(r);
  }
  /** Replace the supplier catalogue (uploaded by scripts/upload-stock-catalogue.mjs). Missing rows are deactivated, not deleted. */
  putCatalogue(rows: CatalogueRow[], replace = true): { added: number; updated: number; deactivated: number; total: number } {
    if (!Array.isArray(rows) || !rows.length) throw new ValidationError({ rows: "No catalogue rows." });
    if (rows.length > 5000) throw new ValidationError({ rows: "At most 5,000 rows." });
    const at = this.now();
    const seen = new Set<string>();
    let added = 0, updated = 0;
    for (const r of rows) {
      const description = String(r.description || "").trim().slice(0, 300);
      const supplier = String(r.supplier || "").trim().slice(0, 80);
      const sku = String(r.sku || "").trim().slice(0, 80);
      if (!description || !supplier) continue;
      const id = `cat-${hashId(`${normKey(supplier)}|${normKey(sku || description)}`)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const price = r.price == null || !Number.isFinite(Number(r.price)) ? null : round2(Number(r.price));
      const exists = this.sql.all(`SELECT id, unit, price_source FROM stock_items WHERE id=?`, id)[0];
      if (exists) {
        // Counting in each but the supplier prices per pack: keep the per-each price in step with the new list.
        const n = str(exists.price_source) === PER_EACH ? packSize(str(exists.unit)) : 0;
        if (n > 1 && price != null) {
          this.sql.run(`UPDATE stock_items SET sku=?, description=?, category=?, brand=?, supplier=?, price=?, active=1, updated_at=? WHERE id=?`, sku, description, String(r.category || ""), String(r.brand || ""), supplier, round2(price / n), at, id);
          updated++;
          continue;
        }
        this.sql.run(
          `UPDATE stock_items SET sku=?, description=?, category=?, brand=?, supplier=?, price=?, price_source=?, active=1, updated_at=? WHERE id=?`,
          sku, description, String(r.category || ""), String(r.brand || ""), supplier, price, String(r.priceSource || ""), at, id,
        );
        updated++;
      } else {
        this.sql.run(
          `INSERT INTO stock_items (id, sku, description, unit, category, brand, supplier, price, price_source, source, active, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          id, sku, description, String(r.unit || "each"), String(r.category || ""), String(r.brand || ""), supplier, price, String(r.priceSource || ""), "catalogue", 1, at,
        );
        added++;
      }
    }
    let deactivated = 0;
    if (replace) {
      for (const r of this.sql.all(`SELECT id FROM stock_items WHERE source='catalogue' AND active=1`)) {
        if (!seen.has(str(r.id))) {
          this.sql.run(`UPDATE stock_items SET active=0 WHERE id=?`, str(r.id));
          deactivated++;
        }
      }
    }
    return { added, updated, deactivated, total: seen.size };
  }
  searchItems(opts: { q?: string; supplier?: string; source?: string; limit?: number; offset?: number; includeInactive?: boolean } = {}): { items: Item[]; total: number } {
    const where: string[] = [];
    const p: SqlVal[] = [];
    if (!opts.includeInactive) where.push("active=1");
    if (opts.supplier) (where.push("supplier=?"), p.push(opts.supplier));
    if (opts.source) (where.push("source=?"), p.push(opts.source));
    for (const word of normKey(opts.q || "").split(" ").filter(Boolean).slice(0, 6)) {
      where.push("(lower(description) LIKE ? OR lower(sku) LIKE ? OR lower(brand) LIKE ? OR lower(category) LIKE ?)");
      p.push(`%${word}%`, `%${word}%`, `%${word}%`, `%${word}%`);
    }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = num(this.sql.all(`SELECT COUNT(*) AS n FROM stock_items ${w}`, ...p)[0]?.n);
    const limit = Math.min(Math.max(opts.limit || 50, 1), 500);
    const items = this.sql.all(`SELECT * FROM stock_items ${w} ORDER BY source DESC, supplier, description LIMIT ? OFFSET ?`, ...p, limit, Math.max(opts.offset || 0, 0)).map((r) => this.item(r));
    return { items, total };
  }
  /**
   * Find a part: which van or the workshop holds an item, by current level (last count plus moves since).
   * Items that are stocked (have a par or a level) come first. Driver names are added by the API from server config.
   */
  whereIs(q: string, limit = 12): { itemId: string; sku: string; description: string; unit: string; places: { locationId: string; name: string; kind: string; staffId: string | null; qty: number; countedAt: string | null }[] }[] {
    const words = normKey(q || "").split(" ").filter(Boolean).slice(0, 6);
    if (!words.length) return [];
    const where = words.map(() => "(lower(i.description) LIKE ? OR lower(i.sku) LIKE ? OR lower(i.brand) LIKE ?)").join(" AND ");
    const args = words.flatMap((w) => [`%${w}%`, `%${w}%`, `%${w}%`]);
    const items = this.sql.all(
      `SELECT i.id, i.sku, i.description, i.unit,
              (SELECT COUNT(*) FROM stock_pars p WHERE p.item_id=i.id) + (SELECT COUNT(*) FROM stock_levels l WHERE l.item_id=i.id AND l.qty>0) AS stocked
         FROM stock_items i WHERE i.active=1 AND ${where} ORDER BY stocked DESC, i.description LIMIT ?`,
      ...args, Math.min(Math.max(limit, 1), 30),
    );
    return items.map((r) => {
      const places = this.sql
        .all(
          `SELECT l.location_id, l.qty, l.counted_at, s.name, s.kind, s.staff_id FROM stock_levels l JOIN stock_locations s ON s.id=l.location_id
            WHERE l.item_id=? AND l.qty>0 AND s.archived=0 ORDER BY CASE s.kind WHEN 'workshop' THEN 0 ELSE 1 END, l.qty DESC`,
          str(r.id),
        )
        .map((x) => ({ locationId: str(x.location_id), name: str(x.name), kind: str(x.kind), staffId: x.staff_id ? str(x.staff_id) : null, qty: num(x.qty), countedAt: x.counted_at ? str(x.counted_at) : null }));
      return { itemId: str(r.id), sku: str(r.sku), description: str(r.description), unit: str(r.unit), places };
    });
  }
  saveItem(input: Partial<Item> & { description: string }): Item {
    const issues: Record<string, string> = {};
    const description = (input.description || "").trim();
    if (!description || description.length > 300) issues.description = "Describe the item.";
    const unit = (input.unit || "each").trim();
    if (!unit || unit.length > 60) issues.unit = "Unit, e.g. each, m, box (up to 60 characters).";
    if (input.price != null && (!Number.isFinite(Number(input.price)) || Number(input.price) < 0)) issues.price = "Price must be 0 or more.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const price = input.price == null || (input.price as unknown) === "" ? null : round2(Number(input.price));
    const at = this.now();
    if (input.id) {
      const cur = this.getItem(input.id);
      this.sql.run(
        `UPDATE stock_items SET sku=?, description=?, unit=?, category=?, brand=?, supplier=?, price=?, price_source=?, active=?, updated_at=? WHERE id=?`,
        input.sku ?? cur.sku, description, unit, input.category ?? cur.category, input.brand ?? cur.brand, input.supplier ?? cur.supplier, price,
        price !== cur.price ? "office" : cur.priceSource, input.active === false ? 0 : 1, at, input.id,
      );
      return this.getItem(input.id);
    }
    const id = `cus-${slug(description)}-${hashId(description + at).slice(0, 4)}`;
    this.sql.run(
      `INSERT INTO stock_items (id, sku, description, unit, category, brand, supplier, price, price_source, source, active, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, input.sku || "", description, unit, input.category || "", input.brand || "", input.supplier || "", price, price == null ? "" : "office", "custom", 1, at,
    );
    return this.getItem(id);
  }

  // ---------- pars ----------
  /** Adds the suggested van kit to a location (only items it doesn't already have a par for). */
  applyKit(locationId: string): { added: number } {
    this.getLocation(locationId);
    let added = 0;
    for (const k of SUGGESTED_VAN_KIT) {
      const itemId = `kit-${k.key}`;
      if (!this.sql.all(`SELECT id FROM stock_items WHERE id=?`, itemId).length) {
        this.sql.run(
          `INSERT INTO stock_items (id, sku, description, unit, category, brand, supplier, price, price_source, source, active, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          itemId, "", k.description, k.unit, k.category, "", "", null, "", "kit", 1, this.now(),
        );
      }
      const r = this.sql.run(`INSERT OR IGNORE INTO stock_pars (location_id, item_id, min, target, bin, suggested) VALUES (?,?,?,?,?,1)`, locationId, itemId, k.min, k.target, "");
      added += r.changes;
    }
    return { added };
  }
  listPars(locationId: string): ParRow[] {
    this.getLocation(locationId);
    return this.sql
      .all(
        `SELECT p.location_id, p.item_id, p.min, p.target, p.bin, p.suggested, i.sku, i.description, i.unit, i.category, i.supplier, i.price, l.qty, l.counted_at
         FROM stock_pars p JOIN stock_items i ON i.id=p.item_id LEFT JOIN stock_levels l ON l.location_id=p.location_id AND l.item_id=p.item_id
         WHERE p.location_id=? ORDER BY CASE WHEN p.bin='' THEN 1 ELSE 0 END, p.bin, i.category, i.description`,
        locationId,
      )
      .map((r) => ({
        locationId: str(r.location_id), itemId: str(r.item_id), sku: str(r.sku), description: str(r.description), unit: str(r.unit), category: str(r.category),
        min: num(r.min), target: num(r.target), bin: str(r.bin), suggested: num(r.suggested) === 1, qty: numOrNull(r.qty), countedAt: r.counted_at ? str(r.counted_at) : null,
        supplier: str(r.supplier), price: numOrNull(r.price),
      }));
  }
  savePars(locationId: string, pars: { itemId: string; min: number; target: number; bin?: string; remove?: boolean }[], suggested = false): { saved: number; removed: number } {
    this.getLocation(locationId);
    const issues: Record<string, string> = {};
    for (const p of pars || []) {
      if (p.remove) continue;
      if (!this.sql.all(`SELECT id FROM stock_items WHERE id=?`, p.itemId).length) issues[p.itemId] = "Unknown item.";
      else if (!(Number(p.min) >= 0) || !(Number(p.target) >= 0)) issues[p.itemId] = "Min and target must be 0 or more.";
      else if (Number(p.target) < Number(p.min)) issues[p.itemId] = "Target must be at least min.";
      else if (p.bin && !/^[A-Za-z0-9 ._/-]{1,16}$/.test(p.bin)) issues[p.itemId] = "Bin label: up to 16 letters/digits, e.g. L2-B3.";
    }
    if (Object.keys(issues).length) throw new ValidationError(issues);
    let saved = 0, removed = 0;
    for (const p of pars) {
      if (p.remove) {
        removed += this.sql.run(`DELETE FROM stock_pars WHERE location_id=? AND item_id=?`, locationId, p.itemId).changes;
        continue;
      }
      this.sql.run(
        `INSERT INTO stock_pars (location_id, item_id, min, target, bin, suggested) VALUES (?,?,?,?,?,?)
         ON CONFLICT(location_id, item_id) DO UPDATE SET min=excluded.min, target=excluded.target, bin=excluded.bin, suggested=excluded.suggested`,
        locationId, p.itemId, Number(p.min), Number(p.target), (p.bin || "").toUpperCase().trim(), suggested ? 1 : 0,
      );
      saved++;
    }
    return { saved, removed };
  }
  parsCsv(): string {
    const locs = new Map(this.listLocations(true).map((l) => [l.id, l.name]));
    const rows = this.sql.all(
      `SELECT p.location_id, p.item_id, p.min, p.target, p.bin, p.suggested, i.sku, i.description, i.unit, i.supplier FROM stock_pars p JOIN stock_items i ON i.id=p.item_id ORDER BY p.location_id, p.bin, i.description`,
    );
    return toCsv([
      ["location", "item_id", "sku", "description", "unit", "min", "target", "bin", "supplier", "suggested", "remove"],
      ...rows.map((r) => [locs.get(str(r.location_id)) || str(r.location_id), str(r.item_id), str(r.sku), str(r.description), str(r.unit), num(r.min), num(r.target), str(r.bin), str(r.supplier), num(r.suggested) ? "suggested - edit me" : "", ""]),
    ]);
  }
  /**
   * Bulk edit pars from a CSV (Excel-friendly: BOM, comma/semicolon/tab, header aliases, "10 m" style numbers).
   * Columns: location, item (item_id or SKU), description, unit, min, target, bin [, remove].
   * Items match by item_id, then a unique SKU, then exact description; otherwise a custom item is created
   * from description + unit. replace=true removes pars for listed locations that aren't in the file.
   * dryRun=true returns the plan without saving. suggested=true keeps the "suggested — edit me" marker on the lines.
   * A unit in the file becomes the item's counting unit (e.g. "100 m roll").
   */
  importParsCsv(text: string, opts: { replace?: boolean; dryRun?: boolean; suggested?: boolean } = {}): {
    saved: number; removed: number; created: number; issues: string[];
    plan: { row: number; location: string; itemId: string | null; description: string; unit: string; min: number; target: number; bin: string; action: "update" | "add" | "create-item" | "remove" | "skip" }[];
    locations: { name: string; dropped: number }[];
  } {
    const clean = String(text || "").replace(/^\uFEFF/, "");
    const first = clean.split(/\r?\n/)[0] || "";
    const delim = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? "\t" : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
    const rows = parseCsv(clean, delim);
    if (rows.length < 2) throw new ValidationError({ csv: "The CSV has no rows." });
    const head = rows[0].map((h) => normKey(h));
    const find = (...names: string[]) => head.findIndex((h) => names.includes(h));
    const c = {
      location: find("location", "van", "vehicle", "loc"),
      itemId: find("item id", "item", "id"),
      sku: find("sku", "code", "item code", "part", "part number", "item sku"),
      description: find("description", "desc", "name", "item name", "product"),
      unit: find("unit", "uom", "units"),
      min: find("min", "minimum", "min qty", "reorder", "reorder point"),
      target: find("target", "max", "maximum", "par", "target qty", "full"),
      bin: find("bin", "shelf", "bin location", "position", "slot"),
      remove: find("remove", "delete"),
    };
    if (c.location < 0 || c.min < 0 || c.target < 0 || (c.itemId < 0 && c.sku < 0 && c.description < 0)) {
      throw new ValidationError({ csv: "Needs columns: location, item/sku or description, min, target (unit and bin optional)." });
    }
    const locs = this.listLocations(true);
    const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const numOf = (v: string) => {
      if (!v) return 0;
      const m = v.replace(",", ".").match(/^-?\d+(\.\d+)?/);
      return m ? Number(m[0]) : NaN;
    };
    const issues: string[] = [];
    const plan: ReturnType<StockCore["importParsCsv"]>["plan"] = [];
    const byLoc = new Map<string, { itemId: string; min: number; target: number; bin?: string; remove?: boolean }[]>();
    const toCreate = new Map<string, { description: string; unit: string; sku: string }>();
    const unitUpdates = new Map<string, { unit: string; price: number | null }>();
    const seenRow = new Set<string>();
    rows.slice(1).forEach((r, i) => {
      if (!r.some((x) => x.trim())) return;
      const line = i + 2;
      const lv = cell(r, c.location);
      const loc = locs.find((l) => l.id === lv || normKey(l.name) === normKey(lv));
      if (!loc) return void issues.push(`Row ${line}: unknown location "${lv}" (use one of: ${locs.filter((l) => !l.archived).map((l) => l.name).join(", ")}).`);
      const rawItem = cell(r, c.itemId), sku = cell(r, c.sku), description = cell(r, c.description), unitIn = cell(r, c.unit);
      let itemId: string | null = null;
      if (rawItem && this.sql.all(`SELECT id FROM stock_items WHERE id=?`, rawItem).length) itemId = rawItem;
      for (const code of [sku, rawItem].filter(Boolean)) {
        if (itemId) break;
        const hit = this.sql.all(`SELECT id FROM stock_items WHERE lower(sku)=? AND active=1 LIMIT 2`, code.toLowerCase());
        if (hit.length === 1) itemId = str(hit[0].id);
        else if (hit.length > 1) {
          const narrowed = description ? this.sql.all(`SELECT id FROM stock_items WHERE lower(sku)=? AND lower(description)=? AND active=1 LIMIT 2`, code.toLowerCase(), description.toLowerCase()) : [];
          if (narrowed.length === 1) itemId = str(narrowed[0].id);
          else return void issues.push(`Row ${line}: SKU "${code}" matches more than one supplier's item; put the item_id from the export instead.`);
        }
      }
      if (!itemId && (description || rawItem)) {
        const d = description || rawItem;
        const hit = this.sql.all(`SELECT id FROM stock_items WHERE lower(description)=? AND active=1 ORDER BY CASE source WHEN 'custom' THEN 0 WHEN 'kit' THEN 1 ELSE 2 END LIMIT 1`, d.toLowerCase());
        if (hit.length) itemId = str(hit[0].id);
      }
      const min = numOf(cell(r, c.min)), target = numOf(cell(r, c.target));
      const remove = /^(y|yes|1|true|x)$/i.test(cell(r, c.remove));
      const bin = cell(r, c.bin).toUpperCase();
      if (!remove && (!(min >= 0) || !(target >= 0))) return void issues.push(`Row ${line}: min and target must be numbers.`);
      const tgt = !remove && target < min ? min : target;
      if (!remove && target < min) issues.push(`Row ${line}: target ${target} is below min ${min}; target set to ${min}.`);
      if (bin && !/^[A-Za-z0-9 ._/-]{1,16}$/.test(bin)) return void issues.push(`Row ${line}: bin "${bin}" is too long or has odd characters (e.g. L2-B3).`);
      let action: "update" | "add" | "create-item" | "remove" | "skip" = "add";
      if (!itemId) {
        const d = description || rawItem;
        if (!d) return void issues.push(`Row ${line}: no description to create the item from.`);
        if (remove) return void issues.push(`Row ${line}: nothing to remove (item not found).`);
        const unit = unitIn || "each";
        if (unit.length > 60) return void issues.push(`Row ${line}: unit too long (60 characters max).`);
        const k = normKey(d);
        if (!toCreate.has(k)) toCreate.set(k, { description: d.slice(0, 300), unit, sku: sku || "" });
        itemId = `new:${k}`;
        action = "create-item";
      } else if (remove) action = "remove";
      else action = this.sql.all(`SELECT item_id FROM stock_pars WHERE location_id=? AND item_id=?`, loc.id, itemId).length ? "update" : "add";
      if (itemId && !itemId.startsWith("new:") && unitIn) {
        const cur = this.sql.all(`SELECT unit, price FROM stock_items WHERE id=?`, itemId)[0];
        if (unitIn.length > 60) issues.push(`Row ${line}: unit "${unitIn.slice(0, 20)}…" is over 60 characters; kept "${str(cur?.unit)}".`);
        else if (cur && str(cur.unit) !== unitIn && !unitUpdates.has(itemId)) {
          // A pack price ("500 bag" at $215) becomes a per-each price when the counting unit changes to each.
          // Only when the old unit itself names a pack size (a price per "500 bag"); a plain "each"/"pack" price stays.
          const n = /^each\b/i.test(unitIn) ? packSize(str(cur.unit)) : 0;
          const perEach = n > 1 && cur.price != null ? round2(num(cur.price) / n) : null;
          unitUpdates.set(itemId, { unit: unitIn, price: perEach });
          issues.push(`Row ${line}: unit changes from "${str(cur.unit)}" to "${unitIn}"${perEach != null ? `; price converted to $${perEach} each` : ""}.`);
        }
      }
      const dupKey = `${loc.id}|${itemId}`;
      if (seenRow.has(dupKey)) issues.push(`Row ${line}: same item listed twice for ${loc.name}; the later row wins.`);
      seenRow.add(dupKey);
      plan.push({ row: line, location: loc.name, itemId: itemId.startsWith("new:") ? null : itemId, description: description || rawItem, unit: unitIn, min, target: tgt, bin, action });
      const list = (byLoc.get(loc.id) || []).filter((x) => x.itemId !== itemId);
      list.push({ itemId, min, target: tgt, bin, remove });
      byLoc.set(loc.id, list);
    });
    const dropped = (locId: string) => {
      const keep = new Set((byLoc.get(locId) || []).map((x) => x.itemId));
      return this.sql.all(`SELECT item_id FROM stock_pars WHERE location_id=?`, locId).map((x) => str(x.item_id)).filter((id) => !keep.has(id));
    };
    const locations = [...byLoc.keys()].map((id) => ({ name: locs.find((l) => l.id === id)!.name, dropped: opts.replace ? dropped(id).length : 0 }));
    if (opts.dryRun) return { saved: 0, removed: 0, created: toCreate.size, issues, plan, locations };
    for (const [id, u] of unitUpdates) {
      if (u.price != null) this.sql.run(`UPDATE stock_items SET unit=?, price=?, price_source=?, updated_at=? WHERE id=?`, u.unit, u.price, PER_EACH, this.now(), id);
      else this.sql.run(`UPDATE stock_items SET unit=?, updated_at=? WHERE id=?`, u.unit, this.now(), id);
    }
    const created = new Map<string, string>();
    for (const [k, v] of toCreate) created.set(`new:${k}`, this.saveItem({ description: v.description, unit: v.unit, sku: v.sku }).id);
    let saved = 0, removed = 0;
    for (const [loc, list] of byLoc) {
      const resolved = list.map((x) => ({ ...x, itemId: created.get(x.itemId) || x.itemId }));
      if (opts.replace) for (const id of dropped(loc)) removed += this.sql.run(`DELETE FROM stock_pars WHERE location_id=? AND item_id=?`, loc, id).changes;
      const r = this.savePars(loc, resolved, Boolean(opts.suggested));
      saved += r.saved;
      removed += r.removed;
    }
    return { saved, removed, created: created.size, issues, plan, locations };
  }

  // ---------- levels & moves ----------
  private level(locationId: string, itemId: string): { qty: number; countedAt: string | null } | null {
    const r = this.sql.all(`SELECT qty, counted_at FROM stock_levels WHERE location_id=? AND item_id=?`, locationId, itemId)[0];
    return r ? { qty: num(r.qty), countedAt: r.counted_at ? str(r.counted_at) : null } : null;
  }
  private move(locationId: string, itemId: string, delta: number, kind: string, ref: string, actor: string, note = "", at = this.now()): void {
    this.sql.run(`INSERT INTO stock_moves (at, location_id, item_id, delta, kind, ref, actor, note) VALUES (?,?,?,?,?,?,?,?)`, at, locationId, itemId, delta, kind, ref, actor, note);
    this.sql.run(
      `INSERT INTO stock_levels (location_id, item_id, qty, counted_at) VALUES (?,?,?,NULL) ON CONFLICT(location_id, item_id) DO UPDATE SET qty=qty+excluded.qty`,
      locationId, itemId, delta,
    );
    this.watchLevel(locationId, itemId, delta, kind, actor);
  }
  levels(locationId: string): { itemId: string; qty: number; countedAt: string | null }[] {
    return this.sql.all(`SELECT item_id, qty, counted_at FROM stock_levels WHERE location_id=?`, locationId).map((r) => ({ itemId: str(r.item_id), qty: num(r.qty), countedAt: r.counted_at ? str(r.counted_at) : null }));
  }
  moves(locationId: string, limit = 100): { at: string; itemId: string; description: string; delta: number; kind: string; ref: string; actor: string; note: string }[] {
    return this.sql
      .all(`SELECT m.*, i.description FROM stock_moves m LEFT JOIN stock_items i ON i.id=m.item_id WHERE m.location_id=? ORDER BY m.id DESC LIMIT ?`, locationId, Math.min(limit, 500))
      .map((r) => ({ at: str(r.at), itemId: str(r.item_id), description: str(r.description), delta: num(r.delta), kind: str(r.kind), ref: str(r.ref), actor: str(r.actor), note: str(r.note) }));
  }

  /** A full or partial count with sign-off. Variance = counted − expected (expected is the running level). */
  submitCount(input: CountInput, actor: string): CountRecord & { duplicate?: boolean } {
    return this.once(input.clientId, () => {
      const loc = this.getLocation(input.locationId);
      const issues: Record<string, string> = {};
      if (!Array.isArray(input.counts) || !input.counts.length) issues.counts = "Count at least one item.";
      const signedName = (input.signedName || "").trim();
      if (!signedName || signedName.length > 80) issues.signedName = "Type your name to sign off the count.";
      for (const c of input.counts || []) if (!(Number(c.qty) >= 0) || !Number.isFinite(Number(c.qty))) issues[c.itemId] = "Counts must be 0 or more.";
      if (Object.keys(issues).length) throw new ValidationError(issues);
      const at = input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : this.now();
      const id = this.id("cnt");
      const pars = new Map(this.listPars(loc.id).map((p) => [p.itemId, p]));
      const lines: CountLine[] = [];
      let allBaseline = true;
      for (const c of input.counts) {
        const it = this.sql.all(`SELECT description, unit, price FROM stock_items WHERE id=?`, c.itemId)[0];
        if (!it) continue;
        const lvl = this.level(loc.id, c.itemId);
        const counted = Number(c.qty);
        const baseline = !lvl || (lvl.countedAt == null && !this.sql.all(`SELECT id FROM stock_moves WHERE location_id=? AND item_id=? AND kind='count' LIMIT 1`, loc.id, c.itemId).length);
        const expected = baseline ? (lvl && lvl.qty !== 0 ? lvl.qty : null) : lvl!.qty;
        const variance = expected == null ? 0 : round2(counted - expected);
        if (expected != null) allBaseline = false;
        const price = numOrNull(it.price);
        lines.push({ itemId: c.itemId, description: str(it.description), unit: str(it.unit), bin: pars.get(c.itemId)?.bin || "", expected, counted, variance, value: price == null ? null : round2(variance * price) });
        const delta = round2(counted - (lvl?.qty ?? 0));
        this.sql.run(`INSERT INTO stock_moves (at, location_id, item_id, delta, kind, ref, actor, note) VALUES (?,?,?,?,?,?,?,?)`, at, loc.id, c.itemId, delta, "count", id, actor, expected == null ? "baseline" : "");
        this.sql.run(
          `INSERT INTO stock_levels (location_id, item_id, qty, counted_at) VALUES (?,?,?,?) ON CONFLICT(location_id, item_id) DO UPDATE SET qty=excluded.qty, counted_at=excluded.counted_at`,
          loc.id, c.itemId, counted, at,
        );
        this.watchLevel(loc.id, c.itemId, delta, "count", actor);
      }
      const varianceQty = round2(lines.reduce((s, l) => s + Math.abs(l.variance), 0));
      const missingValue = round2(lines.reduce((s, l) => s + (l.value != null && l.value < 0 ? -l.value : 0), 0));
      const netValue = round2(lines.reduce((s, l) => s + (l.value || 0), 0));
      this.sql.run(
        `INSERT INTO stock_counts (id, location_id, at, actor, signed_name, lines, variance_qty, missing_value, net_value, baseline) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id, loc.id, at, actor, signedName, JSON.stringify(lines), varianceQty, missingValue, netValue, allBaseline ? 1 : 0,
      );
      return { id, locationId: loc.id, at, actor, signedName, lines, varianceQty, missingValue, netValue, baseline: allBaseline };
    });
  }
  private count(r: Row): CountRecord {
    return {
      id: str(r.id), locationId: str(r.location_id), at: str(r.at), actor: str(r.actor), signedName: str(r.signed_name), lines: JSON.parse(str(r.lines) || "[]"),
      varianceQty: num(r.variance_qty), missingValue: num(r.missing_value), netValue: num(r.net_value), baseline: num(r.baseline) === 1,
    };
  }
  listCounts(opts: { locationId?: string; limit?: number } = {}): CountRecord[] {
    const rows = opts.locationId
      ? this.sql.all(`SELECT * FROM stock_counts WHERE location_id=? ORDER BY at DESC LIMIT ?`, opts.locationId, opts.limit || 20)
      : this.sql.all(`SELECT * FROM stock_counts ORDER BY at DESC LIMIT ?`, opts.limit || 50);
    return rows.map((r) => this.count(r));
  }
  getCount(id: string): CountRecord {
    const r = this.sql.all(`SELECT * FROM stock_counts WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Count not found."), { status: 404 });
    return this.count(r);
  }

  /** "Used / took from van" (qty is positive; used subtracts), "found" adds, "adjust" is a signed correction. */
  adjust(input: AdjustInput, actor: string): { ok: true; qty: number; restock: { need: number; unit: string; workshopLow: boolean } | null; duplicate?: boolean } {
    return this.once(input.clientId, () => {
      this.getLocation(input.locationId);
      this.getItem(input.itemId);
      const q = Number(input.qty);
      if (!Number.isFinite(q) || q === 0 || (input.kind !== "adjust" && q < 0)) throw new ValidationError({ qty: "Enter a quantity." });
      if (!["used", "found", "adjust"].includes(input.kind)) throw new ValidationError({ kind: "Unknown adjustment." });
      const delta = input.kind === "used" ? -Math.abs(q) : input.kind === "found" ? Math.abs(q) : q;
      this.move(input.locationId, input.itemId, round2(delta), input.kind, (input.jobNumber || "").slice(0, 30), actor, (input.note || "").slice(0, 200), input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : undefined);
      const qty = this.level(input.locationId, input.itemId)?.qty ?? 0;
      return { ok: true as const, qty, restock: this.restockFor(input.locationId, input.itemId, qty) };
    });
  }

  /** If an item at a location is at/below min: how many to bring it to target, and whether the Workshop is low too. */
  private restockFor(locationId: string, itemId: string, qty: number): { need: number; unit: string; workshopLow: boolean } | null {
    const p = this.sql.all(`SELECT p.min, p.target, i.unit FROM stock_pars p JOIN stock_items i ON i.id=p.item_id WHERE p.location_id=? AND p.item_id=?`, locationId, itemId)[0];
    if (!p) return null;
    const need = needToTarget(qty, num(p.min), num(p.target));
    if (need <= 0) return null;
    const ws = this.sql.all(`SELECT p.min, l.qty FROM stock_pars p LEFT JOIN stock_levels l ON l.location_id=p.location_id AND l.item_id=p.item_id WHERE p.location_id=? AND p.item_id=?`, WORKSHOP_ID, itemId)[0];
    const wsQty = this.level(WORKSHOP_ID, itemId)?.qty ?? 0;
    const workshopLow = ws ? wsQty - need <= num(ws.min) : wsQty < need;
    return { need, unit: str(p.unit), workshopLow };
  }

  /** The tech's most used items on this van (last 60 days), most frequent first, then most recent. */
  frequentItems(locationId: string, limit = 8): string[] {
    const since = new Date(this.clock().getTime() - 60 * 86400_000).toISOString();
    return this.sql
      .all(`SELECT item_id, COUNT(*) AS n, MAX(at) AS last FROM stock_moves WHERE location_id=? AND kind IN ('used','sm8') AND at>=? GROUP BY item_id ORDER BY n DESC, last DESC LIMIT ?`, locationId, since, limit)
      .map((r) => str(r.item_id));
  }

  /**
   * "Tomorrow's restock" pick list: every van line at or below min, with qty to bring it to target, what the Workshop
   * has, and which Workshop items would drop to/below min (→ supplier order suggestions). Pending restocks are netted off.
   */
  pickList(): {
    vans: { locationId: string; locationName: string; staffId: string | null; lines: { itemId: string; description: string; unit: string; bin: string; qty: number | null; min: number; target: number; need: number; workshopQty: number | null; usedRecently: number }[] }[];
    workshopShort: { itemId: string; description: string; unit: string; workshopQty: number; picks: number; min: number; target: number; supplier: string; orderQty: number }[];
  } {
    const pendingIn = new Map<string, number>();
    for (const t of this.listTransfers({ status: "pending", limit: 200 })) for (const l of t.lines) pendingIn.set(`${t.toId}|${l.itemId}`, (pendingIn.get(`${t.toId}|${l.itemId}`) || 0) + l.qty);
    const since = new Date(this.clock().getTime() - 2 * 86400_000).toISOString();
    const picks = new Map<string, number>();
    const vans = [];
    for (const loc of this.listLocations().filter((l) => l.kind === "van")) {
      const lines = [];
      for (const p of this.listPars(loc.id)) {
        const have = (p.qty ?? 0) + (pendingIn.get(`${loc.id}|${p.itemId}`) || 0);
        if (p.qty == null && !pendingIn.has(`${loc.id}|${p.itemId}`)) continue; // never counted: not a pick yet
        const need = needToTarget(have, p.min, p.target);
        if (need <= 0) continue;
        const used = -num(this.sql.all(`SELECT SUM(delta) AS d FROM stock_moves WHERE location_id=? AND item_id=? AND kind IN ('used','sm8') AND at>=?`, loc.id, p.itemId, since)[0]?.d);
        lines.push({ itemId: p.itemId, description: p.description, unit: p.unit, bin: p.bin, qty: p.qty, min: p.min, target: p.target, need, workshopQty: this.level(WORKSHOP_ID, p.itemId)?.qty ?? null, usedRecently: used });
        picks.set(p.itemId, (picks.get(p.itemId) || 0) + need);
      }
      for (const r of this.listReminders({ locationId: loc.id, status: "active" })) {
        if (lines.some((l) => l.itemId === r.itemId)) continue;
        const it = this.getItem(r.itemId);
        lines.push({ itemId: r.itemId, description: it.description, unit: it.unit, bin: "", qty: r.qty, min: r.min, target: r.target, need: r.need, workshopQty: this.level(WORKSHOP_ID, r.itemId)?.qty ?? null, usedRecently: 0 });
        picks.set(r.itemId, (picks.get(r.itemId) || 0) + r.need);
      }
      if (lines.length) vans.push({ locationId: loc.id, locationName: loc.name, staffId: loc.staffId, lines });
    }
    const wsPars = new Map(this.listPars(WORKSHOP_ID).map((p) => [p.itemId, p]));
    const workshopShort = [];
    for (const [itemId, n] of picks) {
      const wsQty = this.level(WORKSHOP_ID, itemId)?.qty ?? 0;
      const par = wsPars.get(itemId);
      const after = wsQty - n;
      if (par ? after <= par.min : after < 0) {
        const it = this.getItem(itemId);
        const target = par?.target ?? 0;
        workshopShort.push({ itemId, description: it.description, unit: it.unit, workshopQty: wsQty, picks: n, min: par?.min ?? 0, target, supplier: it.supplier, orderQty: Math.max(0, Math.ceil(target - after)) });
      }
    }
    return { vans, workshopShort };
  }

  // ---------- transfers ----------
  private transfer(r: Row): Transfer {
    return {
      id: str(r.id), fromId: str(r.from_id), toId: str(r.to_id), status: str(r.status) as Transfer["status"], createdAt: str(r.created_at), createdBy: str(r.created_by),
      confirmedAt: r.confirmed_at ? str(r.confirmed_at) : null, confirmedBy: r.confirmed_by ? str(r.confirmed_by) : null, note: str(r.note), lines: JSON.parse(str(r.lines) || "[]"),
    };
  }
  /** Lines to bring a van back to target (items under min only). */
  restockLines(locationId: string): { itemId: string; description: string; unit: string; qty: number; workshopQty: number | null }[] {
    return this.listPars(locationId)
      .map((p) => ({ p, need: needToTarget(p.qty, p.min, p.target) }))
      .filter((x) => x.need > 0)
      .map(({ p, need }) => ({ itemId: p.itemId, description: p.description, unit: p.unit, qty: need, workshopQty: this.level(WORKSHOP_ID, p.itemId)?.qty ?? null }));
  }
  createTransfer(input: { fromId: string; toId: string; lines: { itemId: string; qty: number }[]; note?: string }, actor: string): Transfer {
    this.getLocation(input.fromId);
    this.getLocation(input.toId);
    if (input.fromId === input.toId) throw new ValidationError({ toId: "Pick a different location." });
    const lines = (input.lines || []).filter((l) => Number(l.qty) > 0).map((l) => {
      const it = this.getItem(l.itemId);
      return { itemId: it.id, description: it.description, unit: it.unit, qty: round2(Number(l.qty)), receivedQty: null };
    });
    if (!lines.length) throw new ValidationError({ lines: "Add at least one line." });
    const id = this.id("trf");
    this.sql.run(`INSERT INTO stock_transfers (id, from_id, to_id, status, lines, note, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)`, id, input.fromId, input.toId, "pending", JSON.stringify(lines), (input.note || "").slice(0, 200), this.now(), actor);
    return this.getTransfer(id);
  }
  getTransfer(id: string): Transfer {
    const r = this.sql.all(`SELECT * FROM stock_transfers WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Transfer not found."), { status: 404 });
    return this.transfer(r);
  }
  listTransfers(opts: { locationId?: string; status?: string; limit?: number } = {}): Transfer[] {
    const where: string[] = [];
    const p: SqlVal[] = [];
    if (opts.locationId) (where.push("(from_id=? OR to_id=?)"), p.push(opts.locationId, opts.locationId));
    if (opts.status) (where.push("status=?"), p.push(opts.status));
    return this.sql.all(`SELECT * FROM stock_transfers ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT ?`, ...p, opts.limit || 30).map((r) => this.transfer(r));
  }
  /** Restock confirm: the receiving tech confirms what actually arrived (defaults to what was sent). */
  confirmTransfer(id: string, received: { itemId: string; qty: number }[] | null, actor: string, clientId?: string): Transfer {
    return this.once(clientId, () => {
      const t = this.getTransfer(id);
      if (t.status !== "pending") throw new ValidationError({ status: "This transfer is already " + t.status + "." });
      const got = new Map((received || []).map((r) => [r.itemId, Number(r.qty)]));
      const at = this.now();
      for (const l of t.lines) {
        const q = got.has(l.itemId) ? got.get(l.itemId)! : l.qty;
        if (!(q >= 0)) throw new ValidationError({ [l.itemId]: "Quantity must be 0 or more." });
        l.receivedQty = round2(q);
        if (q > 0) {
          this.move(t.fromId, l.itemId, -q, "transfer-out", id, actor, "", at);
          this.move(t.toId, l.itemId, q, "transfer-in", id, actor, "", at);
        }
      }
      this.sql.run(`UPDATE stock_transfers SET status='done', lines=?, confirmed_at=?, confirmed_by=? WHERE id=?`, JSON.stringify(t.lines), at, actor, id);
      return this.getTransfer(id);
    });
  }
  cancelTransfer(id: string): Transfer {
    const t = this.getTransfer(id);
    if (t.status !== "pending") throw new ValidationError({ status: "Only pending transfers can be cancelled." });
    this.sql.run(`UPDATE stock_transfers SET status='cancelled' WHERE id=?`, id);
    return this.getTransfer(id);
  }

  // ---------- wholesaler pick list (job kits) ----------
  getJobKits(): JobKit[] {
    const r = this.sql.all(`SELECT value FROM stock_settings WHERE key='jobKits'`)[0];
    return r ? (JSON.parse(str(r.value)) as JobKit[]) : DEFAULT_JOB_KITS;
  }
  saveJobKits(kits: JobKit[] | null): JobKit[] {
    if (kits == null) {
      this.sql.run(`DELETE FROM stock_settings WHERE key='jobKits'`);
      return DEFAULT_JOB_KITS;
    }
    const issues: Record<string, string> = {};
    if (!Array.isArray(kits) || kits.length > 30) issues.kits = "Up to 30 job types.";
    const clean = (Array.isArray(kits) ? kits : []).map((k, i) => {
      const type = String(k.type || "").trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 30);
      if (!type) issues[`kit${i}`] = "Each job type needs a name.";
      try {
        new RegExp(String(k.match || ""), "i");
      } catch {
        issues[`kit${i}`] = `${k.label || type}: the "recognise by" words aren't valid.`;
      }
      const lines = (Array.isArray(k.lines) ? k.lines : []).slice(0, 40).map((l, j) => ({
        key: String(l.key || `${type}-${j + 1}`).slice(0, 40), label: String(l.label || "").trim().slice(0, 160), qty: Math.max(0, Number(l.qty) || 0), unit: String(l.unit || "each").slice(0, 20),
        search: String(l.search || l.label || "").trim().slice(0, 80), why: String(l.why || "").slice(0, 200), ...(l.check ? { check: String(l.check).slice(0, 240) } : {}),
      })).filter((l) => l.label);
      return { type, label: String(k.label || type).slice(0, 60), match: String(k.match || "").slice(0, 300), lines };
    });
    if (Object.keys(issues).length) throw new ValidationError(issues);
    this.sql.run(`INSERT OR REPLACE INTO stock_settings (key, value) VALUES ('jobKits', ?)`, JSON.stringify(clean));
    return clean;
  }
  getWholesalerSettings(): { daysAhead: number; useAi: boolean } {
    const r = this.sql.all(`SELECT value FROM stock_settings WHERE key='wholesaler'`)[0];
    return { daysAhead: 3, useAi: true, ...(r ? JSON.parse(str(r.value)) : {}) };
  }
  saveWholesalerSettings(input: { daysAhead?: number; useAi?: boolean }): { daysAhead: number; useAi: boolean } {
    const next = { ...this.getWholesalerSettings(), ...input };
    if (!Number.isInteger(next.daysAhead) || next.daysAhead < 0 || next.daysAhead > 10) throw new ValidationError({ daysAhead: "0 to 10 working days." });
    const clean = { daysAhead: next.daysAhead, useAi: Boolean(next.useAi) };
    this.sql.run(`INSERT OR REPLACE INTO stock_settings (key, value) VALUES ('wholesaler', ?)`, JSON.stringify(clean));
    return clean;
  }
  /**
   * Match free-text gear ("rcbo 32a", "6mm twin earth") to a stock item: the van's own list first, then the catalogue.
   * Returns what's on the van now. No prices.
   */
  matchGear(locationId: string | null, searches: string[]): ({ itemId: string; description: string; unit: string; inVan: number | null } | null)[] {
    const pars = locationId ? this.listPars(locationId) : [];
    return searches.map((q) => {
      const words = normKey(q).split(" ").filter(Boolean);
      if (!words.length) return null;
      const has = (t: string) => words.every((w) => normKey(t).includes(w));
      const par = pars.find((p) => has(`${p.description} ${p.sku} ${p.category}`));
      if (par) return { itemId: par.itemId, description: par.description, unit: par.unit, inVan: par.qty ?? (locationId ? this.level(locationId, par.itemId)?.qty ?? null : null) };
      // Loosen: drop words from the end until something matches (e.g. "conduit 25mm" → "conduit").
      for (let n = words.length; n >= 1; n--) {
        const sub = words.slice(0, n);
        const it = this.searchItems({ q: sub.join(" "), limit: 5 }).items.find((x) => sub.every((w) => normKey(`${x.description} ${x.sku} ${x.category || ""}`).includes(w)));
        if (it) return { itemId: it.id, description: it.description, unit: it.unit, inVan: locationId ? this.level(locationId, it.id)?.qty ?? null : null };
        const p2 = pars.find((p) => words.slice(0, n).every((w) => normKey(`${p.description} ${p.sku}`).includes(w)));
        if (p2) return { itemId: p2.itemId, description: p2.description, unit: p2.unit, inVan: p2.qty };
      }
      return null;
    });
  }
  /** "Grabbed it": items bought at the wholesaler go onto the van (a receipt, like a restock in). */
  receivePurchase(input: { locationId: string; lines: { itemId: string; qty: number }[]; note?: string; clientId?: string; at?: string }, actor: string): { ok: true; added: number; duplicate?: boolean } {
    return this.once(input.clientId, () => {
      this.getLocation(input.locationId);
      const at = input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : this.now();
      let added = 0;
      for (const l of input.lines || []) {
        const q = round2(Number(l.qty));
        if (!(q > 0)) continue;
        this.getItem(l.itemId);
        this.move(input.locationId, l.itemId, q, "purchase", "wholesaler", actor, (input.note || "").slice(0, 120), at);
        added++;
      }
      if (!added) throw new ValidationError({ lines: "Tick at least one item." });
      return { ok: true as const, added };
    });
  }

  // ---------- restock reminders ----------
  /** The store's clock (tests run it at a fixed time). */
  clockNow(): string {
    return this.now();
  }
  getRestockSettings(): RestockSettings {
    const r = this.sql.all(`SELECT value FROM stock_settings WHERE key='restockReminders'`)[0];
    return { ...DEFAULT_RESTOCK, ...(r ? (JSON.parse(str(r.value)) as Partial<RestockSettings>) : {}) };
  }
  saveRestockSettings(input: Partial<RestockSettings>): RestockSettings {
    const next = { ...this.getRestockSettings(), ...input };
    const issues: Record<string, string> = {};
    if (![1, 2, 3, 4].includes(Number(next.intervalHours))) issues.intervalHours = "Repeat every 1, 2, 3 or 4 hours.";
    // The worker wakes hourly 7 am–6 pm Perth (cron), so the window has to sit inside that.
    if (!Number.isInteger(next.startHour) || next.startHour < 7 || next.startHour > 18) issues.startHour = "Start between 7 am and 6 pm.";
    if (!Number.isInteger(next.endHour) || next.endHour < next.startHour || next.endHour > 18) issues.endHour = "Finish after the start, by 6 pm.";
    if (!Array.isArray(next.days) || !next.days.length || next.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) issues.days = "Pick at least one day.";
    if (!Number.isInteger(next.orderPauseDays) || next.orderPauseDays < 1 || next.orderPauseDays > 30) issues.orderPauseDays = "1 to 30 days.";
    if (next.office != null && (!Array.isArray(next.office) || next.office.some((x) => typeof x !== "string"))) issues.office = "Pick office users.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const clean: RestockSettings = {
      enabled: Boolean(next.enabled), intervalHours: Number(next.intervalHours), startHour: next.startHour, endHour: next.endHour, days: [...new Set(next.days)].sort(),
      skipHolidays: Boolean(next.skipHolidays), notifyDriver: Boolean(next.notifyDriver), office: next.office == null ? null : [...new Set(next.office)], orderPauseDays: next.orderPauseDays,
    };
    this.sql.run(`INSERT OR REPLACE INTO stock_settings (key, value) VALUES ('restockReminders', ?)`, JSON.stringify(clean));
    return clean;
  }

  private reminderRow(r: Row): RestockReminder {
    const locationId = str(r.location_id);
    const itemId = str(r.item_id);
    const par = this.sql.all(`SELECT min, target FROM stock_pars WHERE location_id=? AND item_id=?`, locationId, itemId)[0];
    const lvl = this.level(locationId, itemId);
    const min = par ? num(par.min) : 0;
    const target = par ? num(par.target) : 0;
    const qty = lvl ? lvl.qty : null;
    const need = target > 0 ? Math.max(1, Math.ceil(target - Math.max(0, qty ?? 0))) : 1;
    return {
      id: str(r.id), locationId, locationName: str(r.loc_name), locationKind: str(r.loc_kind) as LocationKind, driverId: r.loc_staff ? str(r.loc_staff) : null,
      itemId, description: str(r.description), unit: str(r.unit), kind: str(r.kind) as ReminderKind, source: str(r.source) as "manual", status: str(r.status) as RestockReminder["status"],
      createdAt: str(r.created_at), createdBy: str(r.created_by), note: str(r.note), qty, min, target, need,
      pausedUntil: r.paused_until ? str(r.paused_until) : null, orderPo: r.order_po ? str(r.order_po) : null,
      resolvedAt: r.resolved_at ? str(r.resolved_at) : null, resolvedBy: r.resolved_by ? str(r.resolved_by) : null, resolvedQty: numOrNull(r.resolved_qty),
    };
  }
  private reminderQuery(where: string, ...p: SqlVal[]): RestockReminder[] {
    return this.sql
      .all(
        `SELECT r.*, l.name AS loc_name, l.kind AS loc_kind, l.staff_id AS loc_staff, i.description, i.unit FROM stock_reminders r
         JOIN stock_locations l ON l.id=r.location_id JOIN stock_items i ON i.id=r.item_id ${where}`,
        ...p,
      )
      .map((r) => this.reminderRow(r));
  }
  getReminder(id: string): RestockReminder {
    const r = this.reminderQuery(`WHERE r.id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Reminder not found."), { status: 404 });
    return r;
  }
  /** Active (open + ordered) by default; "open" = needs a push now (ordered ones whose pause has passed count as open). */
  listReminders(opts: { locationId?: string; locationIds?: string[]; status?: "active" | "open" | "closed" | "all"; limit?: number } = {}): RestockReminder[] {
    this.reopenPaused();
    const where: string[] = [];
    const p: SqlVal[] = [];
    const status = opts.status || "active";
    if (status === "active") where.push(`r.status IN ('open','ordered')`);
    else if (status === "open") where.push(`r.status='open'`);
    else if (status === "closed") where.push(`r.status IN ('restocked','cancelled')`);
    if (opts.locationId) (where.push("r.location_id=?"), p.push(opts.locationId));
    if (opts.locationIds) {
      if (!opts.locationIds.length) return [];
      where.push(`r.location_id IN (${opts.locationIds.map(() => "?").join(",")})`);
      p.push(...opts.locationIds);
    }
    const order = status === "closed" || status === "all" ? "r.resolved_at DESC, r.created_at DESC" : "CASE r.status WHEN 'open' THEN 0 ELSE 1 END, CASE r.kind WHEN 'out' THEN 0 ELSE 1 END, r.created_at";
    return this.reminderQuery(`${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT ?`, ...p, opts.limit || 200);
  }
  /** Ordered reminders whose "expected by" date has arrived start reminding again. */
  private reopenPaused(): void {
    this.sql.run(`UPDATE stock_reminders SET status='open', note=TRIM(note || ' (order due ' || paused_until || ', not marked restocked)') WHERE status='ordered' AND paused_until IS NOT NULL AND paused_until<=?`, perthDay(this.clock()));
  }

  /** Tap "Last one used / ran out" or "Running low" (or a level hit 0 / dropped below min). One active reminder per item and place. */
  raiseReminder(input: { locationId: string; itemId: string; kind: ReminderKind; note?: string; clientId?: string; source?: "manual" | "auto" }, actor: string): RestockReminder & { duplicate?: boolean; existed?: boolean } {
    return this.once(input.clientId, () => {
      this.getLocation(input.locationId);
      this.getItem(input.itemId);
      const kind: ReminderKind = input.kind === "low" ? "low" : "out";
      const cur = this.sql.all(`SELECT id, kind, status FROM stock_reminders WHERE location_id=? AND item_id=? AND status IN ('open','ordered')`, input.locationId, input.itemId)[0];
      if (cur) {
        // "Ran out" beats "running low"; a new report on an ordered item keeps it ordered (it's on the way).
        if (kind === "out" && str(cur.kind) !== "out") this.sql.run(`UPDATE stock_reminders SET kind='out' WHERE id=?`, str(cur.id));
        if (input.note) this.sql.run(`UPDATE stock_reminders SET note=? WHERE id=?`, input.note.slice(0, 200), str(cur.id));
        return { ...this.getReminder(str(cur.id)), existed: true };
      }
      const id = this.id("rem");
      this.sql.run(
        `INSERT INTO stock_reminders (id, location_id, item_id, kind, source, status, created_at, created_by, note) VALUES (?,?,?,?,?,?,?,?,?)`,
        id, input.locationId, input.itemId, kind, input.source || "manual", "open", this.now(), actor, (input.note || "").slice(0, 200),
      );
      return this.getReminder(id);
    });
  }

  /**
   * Restocked (optionally "now have N": sets the level like a one-line count) or Ordered (paused until a date).
   * Closing from the van or the office closes it for everyone.
   */
  resolveReminder(id: string, input: { action: "restocked" | "ordered" | "cancel"; qty?: number | null; until?: string; po?: string; clientId?: string }, actor: string): RestockReminder & { duplicate?: boolean } {
    return this.once(input.clientId, () => {
      const r = this.getReminder(id);
      if (!ACTIVE.includes(r.status)) return r; // already closed by someone else: nothing to do
      const at = this.now();
      if (input.action === "ordered") {
        const until = input.until && /^\d{4}-\d{2}-\d{2}$/.test(input.until) ? input.until : addDays(perthDay(this.clock()), this.getRestockSettings().orderPauseDays);
        if (until <= perthDay(this.clock())) throw new ValidationError({ until: "Pick a date after today." });
        this.sql.run(`UPDATE stock_reminders SET status='ordered', paused_until=?, order_po=COALESCE(?, order_po) WHERE id=?`, until, input.po || null, id);
        return this.getReminder(id);
      }
      if (input.action === "restocked" && input.qty != null && input.qty !== ("" as unknown)) {
        const q = Number(input.qty);
        if (!Number.isFinite(q) || q < 0) throw new ValidationError({ qty: "Quantity must be 0 or more." });
        const lvl = this.level(r.locationId, r.itemId);
        // close first so the level change below doesn't re-open or re-close it
        this.sql.run(`UPDATE stock_reminders SET status='restocked', resolved_at=?, resolved_by=?, resolved_qty=? WHERE id=?`, at, actor, q, id);
        const delta = round2(q - (lvl?.qty ?? 0));
        this.sql.run(`INSERT INTO stock_moves (at, location_id, item_id, delta, kind, ref, actor, note) VALUES (?,?,?,?,?,?,?,?)`, at, r.locationId, r.itemId, delta, "restock", id, actor, "restock reminder: now have");
        this.sql.run(
          `INSERT INTO stock_levels (location_id, item_id, qty, counted_at) VALUES (?,?,?,?) ON CONFLICT(location_id, item_id) DO UPDATE SET qty=excluded.qty, counted_at=excluded.counted_at`,
          r.locationId, r.itemId, q, at,
        );
        return this.getReminder(id);
      }
      this.sql.run(`UPDATE stock_reminders SET status=?, resolved_at=?, resolved_by=? WHERE id=?`, input.action === "cancel" ? "cancelled" : "restocked", at, actor, id);
      return this.getReminder(id);
    });
  }

  /** Every level change: hit 0 / dropped below min → auto reminder; back up to min (restock in, receipt, count) → auto close. */
  private watchLevel(locationId: string, itemId: string, delta: number, kind: string, actor: string): void {
    const par = this.sql.all(`SELECT min FROM stock_pars WHERE location_id=? AND item_id=?`, locationId, itemId)[0];
    const qty = this.level(locationId, itemId)?.qty ?? 0;
    const min = par ? num(par.min) : 0;
    if (par && (delta < 0 || kind === "count")) {
      const k: ReminderKind | null = qty <= 0 ? "out" : min > 0 && qty < min ? "low" : null;
      if (k) {
        this.raiseReminder({ locationId, itemId, kind: k, source: "auto", note: kind === "count" ? "from the count" : "" }, actor);
        return;
      }
    }
    if (delta > 0 || kind === "count") {
      if (qty >= Math.max(1, min)) {
        this.sql.run(
          `UPDATE stock_reminders SET status='restocked', resolved_at=?, resolved_by=?, resolved_qty=? WHERE location_id=? AND item_id=? AND status IN ('open','ordered')`,
          this.now(), `auto:${kind}`, qty, locationId, itemId,
        );
      }
    }
  }

  /**
   * Who to push and which reminders each person gets, bundled: the van's driver (from the vehicle list) for their van,
   * office users for everything (the workshop goes to office only). Sends when someone has a reminder they haven't been
   * told about, or when the repeat interval has passed. Outside the window (days/hours, Perth) nothing is due.
   */
  dueRestockPushes(officeIds: string[], when: Date | string = this.clock()): { inWindow: boolean; why: string; pushes: { staffId: string; reminders: RestockReminder[]; isNew: boolean }[] } {
    const at = new Date(when);
    const set = this.getRestockSettings();
    const day = perthDay(at);
    const hour = new Date(at.getTime() + 8 * 3600_000).getUTCHours();
    const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    const open = this.listReminders({ status: "open" });
    const why = !set.enabled ? "restock reminders are off" : !set.days.includes(dow) ? "not a reminder day" : hour < set.startHour || hour > set.endHour ? "outside reminder hours" : "";
    if (why) return { inWindow: false, why, pushes: [] };
    const office = set.office == null ? officeIds : officeIds.filter((id) => set.office!.includes(id));
    const per = new Map<string, RestockReminder[]>();
    const add = (sid: string, r: RestockReminder) => per.set(sid, [...(per.get(sid) || []), r]);
    for (const r of open) {
      if (set.notifyDriver && r.locationKind === "van" && r.driverId) add(r.driverId, r);
      for (const o of office) if (o !== r.driverId) add(o, r);
    }
    const pushes = [];
    for (const [staffId, list] of per) {
      const prev = this.sql.all(`SELECT last_at, ids FROM stock_reminder_sends WHERE staff_id=?`, staffId)[0];
      const told = new Set<string>(prev ? (JSON.parse(str(prev.ids) || "[]") as string[]) : []);
      const isNew = list.some((r) => !told.has(r.id));
      const lastAt = prev ? Date.parse(str(prev.last_at)) : 0;
      // 10 minutes of slack so an hourly cron tick doesn't miss a 2-hour repeat by seconds
      const due = isNew || at.getTime() - lastAt >= set.intervalHours * 3600_000 - 10 * 60_000;
      if (due) pushes.push({ staffId, reminders: list, isNew });
    }
    return { inWindow: true, why: "", pushes };
  }
  markRestockPushed(staffId: string, ids: string[], at = this.now()): void {
    this.sql.run(`INSERT OR REPLACE INTO stock_reminder_sends (staff_id, last_at, ids) VALUES (?,?,?)`, staffId, at, JSON.stringify(ids));
  }
  /** Open reminders a person should see: their van's, plus everything for office users. */
  reminderCount(locationIds: string[] | null): number {
    this.reopenPaused();
    if (locationIds && !locationIds.length) return 0;
    const r = locationIds
      ? this.sql.all(`SELECT COUNT(*) AS n FROM stock_reminders WHERE status='open' AND location_id IN (${locationIds.map(() => "?").join(",")})`, ...locationIds)[0]
      : this.sql.all(`SELECT COUNT(*) AS n FROM stock_reminders WHERE status='open'`)[0];
    return num(r?.n);
  }

  // ---------- restock dashboard & orders ----------
  restock(): { locationId: string; locationName: string; kind: string; itemId: string; sku: string; description: string; unit: string; qty: number | null; min: number; target: number; need: number; supplier: string; price: number | null; onOrder: number; suggested: boolean; reminder: null | { id: string; kind: ReminderKind; status: string } }[] {
    const onOrder = new Map(
      this.sql
        .all(`SELECT l.item_id, SUM(l.qty - l.received_qty) AS n FROM stock_order_lines l JOIN stock_orders o ON o.id=l.order_id WHERE o.status IN ('draft','sent','part_received') GROUP BY l.item_id`)
        .map((r) => [str(r.item_id), num(r.n)]),
    );
    const out = [];
    for (const loc of this.listLocations()) {
      for (const p of this.listPars(loc.id)) {
        const need = needToTarget(p.qty, p.min, p.target);
        if (need <= 0) continue;
        out.push({ locationId: loc.id, locationName: loc.name, kind: loc.kind, itemId: p.itemId, sku: p.sku, description: p.description, unit: p.unit, qty: p.qty, min: p.min, target: p.target, need, supplier: p.supplier || "", price: p.price ?? null, onOrder: onOrder.get(p.itemId) || 0, suggested: p.suggested, reminder: null as null | { id: string; kind: ReminderKind; status: string } });
      }
    }
    // Open restock reminders ("ran out" / "running low") feed the restock list and the next supplier order.
    for (const r of this.listReminders({ status: "active" })) {
      const line = out.find((l) => l.locationId === r.locationId && l.itemId === r.itemId);
      const rem = { id: r.id, kind: r.kind, status: r.status };
      if (line) {
        line.reminder = rem;
        line.need = Math.max(line.need, r.need);
        continue;
      }
      const it = this.getItem(r.itemId);
      out.push({ locationId: r.locationId, locationName: r.locationName, kind: r.locationKind, itemId: r.itemId, sku: it.sku, description: it.description, unit: it.unit, qty: r.qty, min: r.min, target: r.target, need: r.need, supplier: it.supplier || "", price: it.price ?? null, onOrder: onOrder.get(r.itemId) || 0, suggested: false, reminder: rem });
    }
    return out;
  }
  private nextPo(): string {
    const r = this.sql.all(`SELECT value FROM stock_settings WHERE key='po_seq'`)[0];
    const n = (r ? Number(JSON.parse(str(r.value))) : 1000) + 1;
    this.sql.run(`INSERT OR REPLACE INTO stock_settings (key, value) VALUES ('po_seq', ?)`, JSON.stringify(n));
    return `${this.getSettings().poPrefix}${n}`;
  }
  /** Groups lines by supplier (line override, else the item's preferred supplier) into draft POs. Lines for the same item merge. */
  createOrders(input: { lines: OrderLineInput[]; delivery?: string; notes?: string }, actor: string): Order[] {
    const lines = (input.lines || []).filter((l) => Number(l.qty) > 0);
    if (!lines.length) throw new ValidationError({ lines: "Pick at least one line with a quantity." });
    const groups = new Map<string, Map<string, { item: Item; qty: number; price: number | null }>>();
    for (const l of lines) {
      const item = this.getItem(l.itemId);
      const supplier = (l.supplier ?? "").trim() || item.supplier || "No supplier set";
      const g = groups.get(supplier) || new Map();
      const cur = g.get(item.id);
      const price = l.price != null && Number.isFinite(Number(l.price)) ? round2(Number(l.price)) : item.price;
      g.set(item.id, { item, qty: round2((cur?.qty || 0) + Number(l.qty)), price: cur?.price ?? price });
      groups.set(supplier, g);
    }
    const delivery = (input.delivery || "").trim() || `Workshop${this.getSettings().workshopAddress ? ` — ${this.getSettings().workshopAddress}` : ""}`;
    const out: Order[] = [];
    for (const [supplier, g] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const id = this.id("po");
      const po = this.nextPo();
      this.sql.run(`INSERT INTO stock_orders (id, po, supplier, status, delivery, notes, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)`, id, po, supplier, "draft", delivery.slice(0, 300), (input.notes || "").slice(0, 500), this.now(), actor);
      for (const { item, qty, price } of g.values()) {
        this.sql.run(`INSERT INTO stock_order_lines (order_id, item_id, sku, description, unit, qty, price, received_qty) VALUES (?,?,?,?,?,?,?,0)`, id, item.id, item.sku, item.description, item.unit, qty, price);
      }
      out.push(this.getOrder(id));
      // Reminders for these items pause (ordered) until the order is due; receiving it closes the workshop ones.
      const until = addDays(perthDay(this.clock()), this.getRestockSettings().orderPauseDays);
      for (const { item } of g.values()) {
        this.sql.run(`UPDATE stock_reminders SET status='ordered', paused_until=?, order_po=? WHERE item_id=? AND status='open'`, until, po, item.id);
      }
    }
    return out;
  }
  getOrder(id: string): Order {
    const r = this.sql.all(`SELECT * FROM stock_orders WHERE id=? OR po=?`, id, id)[0];
    if (!r) throw Object.assign(new Error("Order not found."), { status: 404 });
    const lines: OrderLine[] = this.sql
      .all(`SELECT * FROM stock_order_lines WHERE order_id=? ORDER BY id`, str(r.id))
      .map((l) => ({ id: num(l.id), itemId: str(l.item_id), sku: str(l.sku), description: str(l.description), unit: str(l.unit), qty: num(l.qty), price: numOrNull(l.price), receivedQty: num(l.received_qty) }));
    return {
      id: str(r.id), po: str(r.po), supplier: str(r.supplier), status: str(r.status) as OrderStatus, delivery: str(r.delivery), notes: str(r.notes),
      createdAt: str(r.created_at), createdBy: str(r.created_by), sentAt: r.sent_at ? str(r.sent_at) : null, receivedAt: r.received_at ? str(r.received_at) : null,
      lines, total: round2(lines.reduce((s, l) => s + (l.price || 0) * l.qty, 0)),
    };
  }
  listOrders(opts: { supplier?: string; status?: string; limit?: number } = {}): Order[] {
    const where: string[] = [];
    const p: SqlVal[] = [];
    if (opts.supplier) (where.push("supplier=?"), p.push(opts.supplier));
    if (opts.status) (where.push("status=?"), p.push(opts.status));
    return this.sql.all(`SELECT id FROM stock_orders ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT ?`, ...p, opts.limit || 100).map((r) => this.getOrder(str(r.id)));
  }
  updateOrder(id: string, input: { status?: "draft" | "sent" | "cancelled"; delivery?: string; notes?: string; supplier?: string; lines?: { id?: number; itemId?: string; qty: number; price?: number | null; remove?: boolean }[] }): Order {
    const o = this.getOrder(id);
    if (input.lines || input.supplier) {
      if (o.status !== "draft") throw new ValidationError({ status: "Only draft orders can be edited." });
      for (const l of input.lines || []) {
        if (l.id && l.remove) this.sql.run(`DELETE FROM stock_order_lines WHERE id=? AND order_id=?`, l.id, o.id);
        else if (l.id) this.sql.run(`UPDATE stock_order_lines SET qty=?, price=? WHERE id=? AND order_id=?`, Math.max(0, Number(l.qty)), l.price == null ? null : round2(Number(l.price)), l.id, o.id);
        else if (l.itemId) {
          const it = this.getItem(l.itemId);
          this.sql.run(`INSERT INTO stock_order_lines (order_id, item_id, sku, description, unit, qty, price, received_qty) VALUES (?,?,?,?,?,?,?,0)`, o.id, it.id, it.sku, it.description, it.unit, Number(l.qty), l.price ?? it.price);
        }
      }
      if (input.supplier) this.sql.run(`UPDATE stock_orders SET supplier=? WHERE id=?`, input.supplier.trim().slice(0, 80), o.id);
    }
    if (input.delivery != null) this.sql.run(`UPDATE stock_orders SET delivery=? WHERE id=?`, input.delivery.slice(0, 300), o.id);
    if (input.notes != null) this.sql.run(`UPDATE stock_orders SET notes=? WHERE id=?`, input.notes.slice(0, 500), o.id);
    if (input.status) {
      const allowed: Record<string, string[]> = { draft: ["sent", "cancelled"], sent: ["draft", "cancelled"], part_received: [], received: [], cancelled: ["draft"] };
      if (input.status !== o.status && !allowed[o.status].includes(input.status)) throw new ValidationError({ status: `Can't change a ${o.status.replace("_", " ")} order to ${input.status}.` });
      this.sql.run(`UPDATE stock_orders SET status=?, sent_at=? WHERE id=?`, input.status, input.status === "sent" ? this.now() : o.sentAt, o.id);
    }
    return this.getOrder(o.id);
  }
  /** Receiving adds stock to the Workshop. Status becomes part_received until every line is in. */
  receiveOrder(id: string, lines: { lineId: number; qty: number }[], actor: string, clientId?: string): Order {
    return this.once(clientId, () => {
      const o = this.getOrder(id);
      if (!["sent", "part_received", "draft"].includes(o.status)) throw new ValidationError({ status: `This order is ${o.status}.` });
      const at = this.now();
      for (const r of lines || []) {
        const l = o.lines.find((x) => x.id === Number(r.lineId));
        const q = Number(r.qty);
        if (!l || !(q > 0)) continue;
        this.sql.run(`UPDATE stock_order_lines SET received_qty=received_qty+? WHERE id=?`, q, l.id);
        if (l.itemId) this.move(WORKSHOP_ID, l.itemId, q, "receive", o.po, actor, "", at);
      }
      const after = this.getOrder(o.id);
      const any = after.lines.some((l) => l.receivedQty > 0);
      const all = after.lines.every((l) => l.receivedQty >= l.qty);
      const status = all ? "received" : any ? "part_received" : after.status;
      this.sql.run(`UPDATE stock_orders SET status=?, received_at=?, sent_at=COALESCE(sent_at, ?) WHERE id=?`, status, all ? at : null, at, o.id);
      return this.getOrder(o.id);
    });
  }
  orderCsv(id: string): string {
    const o = this.getOrder(id);
    return toCsv([
      ["po", "supplier", "sku", "description", "unit", "qty", "unit_price_ex_gst", "line_total_ex_gst", "received_qty"],
      ...o.lines.map((l) => [o.po, o.supplier, l.sku, l.description, l.unit, l.qty, l.price ?? "", l.price == null ? "" : round2(l.price * l.qty), l.receivedQty]),
    ]);
  }
  listSuppliers(): (Supplier & { items: number; orders: number })[] {
    const names = new Set(this.sql.all(`SELECT DISTINCT supplier FROM stock_items WHERE supplier<>''`).map((r) => str(r.supplier)));
    for (const r of this.sql.all(`SELECT name FROM stock_suppliers`)) names.add(str(r.name));
    for (const r of this.sql.all(`SELECT DISTINCT supplier FROM stock_orders`)) names.add(str(r.supplier));
    return [...names].sort().map((name) => {
      const s = this.sql.all(`SELECT * FROM stock_suppliers WHERE name=?`, name)[0] || {};
      return {
        name, email: str(s.email), account: str(s.account), phone: str(s.phone), notes: str(s.notes),
        items: num(this.sql.all(`SELECT COUNT(*) AS n FROM stock_items WHERE supplier=? AND active=1`, name)[0]?.n),
        orders: num(this.sql.all(`SELECT COUNT(*) AS n FROM stock_orders WHERE supplier=?`, name)[0]?.n),
      };
    });
  }
  saveSupplier(input: Supplier): Supplier {
    const name = (input.name || "").trim();
    if (!name) throw new ValidationError({ name: "Supplier name." });
    if (input.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email.trim())) throw new ValidationError({ email: "That email doesn't look right." });
    this.sql.run(`INSERT OR REPLACE INTO stock_suppliers (name, email, account, phone, notes) VALUES (?,?,?,?,?)`, name, (input.email || "").trim(), (input.account || "").trim(), (input.phone || "").trim(), (input.notes || "").slice(0, 300));
    return { name, email: (input.email || "").trim(), account: (input.account || "").trim(), phone: (input.phone || "").trim(), notes: input.notes || "" };
  }

  // ---------- ServiceM8 usage ----------
  private pending(r: Row): Pending {
    return {
      id: str(r.id), jobUuid: str(r.job_uuid), jobNumber: str(r.job_number), staffId: r.staff_id ? str(r.staff_id) : null, locationId: r.location_id ? str(r.location_id) : null,
      itemId: r.item_id ? str(r.item_id) : null, name: str(r.name), code: str(r.code), key: str(r.key), qty: num(r.qty), at: str(r.at), status: str(r.status) as PendingStatus, decidedBy: r.decided_by ? str(r.decided_by) : null,
    };
  }
  private matchItem(name: string, code: string): string | null {
    for (const k of [code && `code:${normKey(code)}`, `name:${normKey(name)}`].filter(Boolean) as string[]) {
      const m = this.sql.all(`SELECT item_id FROM stock_map WHERE key=?`, k)[0];
      if (m) return str(m.item_id);
    }
    if (code) {
      const hit = this.sql.all(`SELECT id FROM stock_items WHERE active=1 AND lower(sku)=? LIMIT 2`, code.toLowerCase().trim());
      if (hit.length === 1) return str(hit[0].id);
    }
    const n = normKey(name);
    if (n) {
      const hit = this.sql.all(`SELECT id, description, sku FROM stock_items WHERE active=1 AND (lower(sku)=? OR lower(description)=?) LIMIT 2`, name.toLowerCase().trim(), name.toLowerCase().trim());
      if (hit.length === 1) return str(hit[0].id);
    }
    return null;
  }
  /** Job materials from ServiceM8 become pending deductions from the assigned tech's van. Existing lines are skipped. */
  ingestUsage(lines: UsageLine[]): { added: number; matched: number; unmatched: number; noVan: number } {
    let added = 0, matched = 0, unmatched = 0, noVan = 0;
    for (const l of lines || []) {
      if (!l.uuid || this.sql.all(`SELECT id FROM stock_pending WHERE id=?`, l.uuid).length) continue;
      const q = Number(l.qty);
      if (!(q > 0)) continue;
      const key = l.code ? `code:${normKey(l.code)}` : `name:${normKey(l.name)}`;
      let itemId = this.matchItem(l.name, l.code);
      const loc = l.staffId ? this.vanFor(l.staffId) : null;
      let status: PendingStatus = itemId === "ignore" ? "ignored" : !itemId ? "unmatched" : !loc ? "nolocation" : "pending";
      if (itemId === "ignore") itemId = null;
      if (status === "pending") matched++;
      if (status === "unmatched") unmatched++;
      if (status === "nolocation") noVan++;
      this.sql.run(
        `INSERT INTO stock_pending (id, job_uuid, job_number, staff_id, location_id, item_id, name, code, key, qty, at, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        l.uuid, l.jobUuid, l.jobNumber, l.staffId, loc?.id || null, itemId, l.name.slice(0, 200), (l.code || "").slice(0, 80), key, round2(q), l.at || this.now(), status,
      );
      added++;
    }
    return { added, matched, unmatched, noVan };
  }
  /**
   * Materials a tech logged in the Infinity App (already posted to ServiceM8 with these uuids): deduct from their van now
   * and record the line as decided, so the ServiceM8 usage pull skips it (same uuid) and nothing is deducted twice.
   * Lines that don't match a stock item / have no van wait on the mapping screen like ServiceM8 lines do.
   */
  recordAppUsage(lines: UsageLine[], actor: string): { uuid: string; status: PendingStatus; location: string | null }[] {
    const out: { uuid: string; status: PendingStatus; location: string | null }[] = [];
    for (const l of lines || []) {
      const prior = l.uuid ? this.sql.all(`SELECT status, location_id FROM stock_pending WHERE id=?`, l.uuid)[0] : null;
      if (!l.uuid || prior) {
        out.push({ uuid: l.uuid, status: (prior ? str(prior.status) : "dismissed") as PendingStatus, location: prior?.location_id ? str(prior.location_id) : null });
        continue;
      }
      const q = round2(Number(l.qty));
      const key = l.code ? `code:${normKey(l.code)}` : `name:${normKey(l.name)}`;
      let itemId = this.matchItem(l.name, l.code);
      const loc = l.staffId ? this.vanFor(l.staffId) : null;
      let status: PendingStatus = itemId === "ignore" ? "ignored" : !itemId ? "unmatched" : !loc ? "nolocation" : "confirmed";
      if (itemId === "ignore") itemId = null;
      if (!(q > 0)) status = "dismissed";
      if (status === "confirmed" && loc && itemId) this.move(loc.id, itemId, -q, "used", l.jobNumber ? `#${l.jobNumber}` : l.jobUuid, actor, "Infinity App: job material", l.at && !Number.isNaN(Date.parse(l.at)) ? new Date(l.at).toISOString() : undefined);
      this.sql.run(
        `INSERT INTO stock_pending (id, job_uuid, job_number, staff_id, location_id, item_id, name, code, key, qty, at, status, decided_by, decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        l.uuid, l.jobUuid, l.jobNumber, l.staffId, loc?.id || null, itemId, l.name.slice(0, 200), (l.code || "").slice(0, 80), key, q, l.at || this.now(), status, status === "confirmed" ? actor : null, status === "confirmed" ? this.now() : null,
      );
      out.push({ uuid: l.uuid, status, location: loc?.id || null });
    }
    return out;
  }
  listPending(opts: { locationId?: string; status?: string[]; limit?: number } = {}): (Pending & { description: string })[] {
    const where: string[] = [];
    const p: SqlVal[] = [];
    if (opts.locationId) (where.push("p.location_id=?"), p.push(opts.locationId));
    if (opts.status?.length) (where.push(`p.status IN (${opts.status.map(() => "?").join(",")})`), p.push(...opts.status));
    return this.sql
      .all(`SELECT p.*, i.description AS item_description FROM stock_pending p LEFT JOIN stock_items i ON i.id=p.item_id ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY p.at DESC LIMIT ?`, ...p, opts.limit || 200)
      .map((r) => ({ ...this.pending(r), description: str(r.item_description) }));
  }
  /** Unmatched SM8 material names, grouped, for the mapping screen. */
  unmatched(): { key: string; name: string; code: string; lines: number; qty: number }[] {
    return this.sql
      .all(`SELECT key, MAX(name) AS name, MAX(code) AS code, COUNT(*) AS n, SUM(qty) AS q FROM stock_pending WHERE status='unmatched' GROUP BY key ORDER BY n DESC LIMIT 300`)
      .map((r) => ({ key: str(r.key), name: str(r.name), code: str(r.code), lines: num(r.n), qty: num(r.q) }));
  }
  /** Map an SM8 material key to a catalogue item (or "ignore" = not van stock). Re-matches waiting lines. */
  mapMaterial(key: string, itemId: string, actor: string): { updated: number } {
    if (!key) throw new ValidationError({ key: "Missing material." });
    if (itemId !== "ignore") this.getItem(itemId);
    this.sql.run(`INSERT OR REPLACE INTO stock_map (key, item_id, by, at) VALUES (?,?,?,?)`, key, itemId, actor, this.now());
    let updated = 0;
    for (const r of this.sql.all(`SELECT * FROM stock_pending WHERE key=? AND status='unmatched'`, key)) {
      const p = this.pending(r);
      const status: PendingStatus = itemId === "ignore" ? "ignored" : p.locationId ? "pending" : "nolocation";
      updated += this.sql.run(`UPDATE stock_pending SET item_id=?, status=? WHERE id=?`, itemId === "ignore" ? null : itemId, status, p.id).changes;
    }
    return { updated };
  }
  /** Confirm (deduct from the van) or dismiss a suggested deduction. */
  resolvePending(id: string, action: "confirm" | "dismiss", actor: string, opts: { qty?: number; locationId?: string } = {}): Pending {
    const r = this.sql.all(`SELECT * FROM stock_pending WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Suggestion not found."), { status: 404 });
    const p = this.pending(r);
    if (!["pending", "nolocation"].includes(p.status)) throw new ValidationError({ status: `Already ${p.status}.` });
    if (action === "confirm") {
      const loc = opts.locationId || p.locationId;
      if (!loc || !p.itemId) throw new ValidationError({ locationId: "Pick the van to deduct from." });
      const q = opts.qty != null ? Number(opts.qty) : p.qty;
      if (!(q > 0)) throw new ValidationError({ qty: "Quantity must be more than 0." });
      this.move(loc, p.itemId, -q, "sm8", p.jobNumber ? `#${p.jobNumber}` : p.jobUuid, actor);
      this.sql.run(`UPDATE stock_pending SET status='confirmed', location_id=?, qty=?, decided_by=?, decided_at=? WHERE id=?`, loc, q, actor, this.now(), id);
    } else this.sql.run(`UPDATE stock_pending SET status='dismissed', decided_by=?, decided_at=? WHERE id=?`, actor, this.now(), id);
    return this.pending(this.sql.all(`SELECT * FROM stock_pending WHERE id=?`, id)[0]);
  }
  ignoreAllUnmatched(actor: string): { updated: number } {
    let updated = 0;
    for (const u of this.unmatched()) updated += this.mapMaterial(u.key, "ignore", actor).updated;
    return { updated };
  }

  // ---------- shrinkage & stockouts ----------
  /** Missing $ (negative count variances) per van per week or month, and the top missing items. */
  shrinkage(opts: { from: string; to: string; period: "week" | "month" }): {
    rows: { locationId: string; locationName: string; period: string; counts: number; missingValue: number; netValue: number; missingQty: number }[];
    top: { itemId: string; description: string; unit: string; missingQty: number; missingValue: number; vans: number }[];
    unpriced: number;
  } {
    const names = new Map(this.listLocations(true).map((l) => [l.id, l.name]));
    const counts = this.sql.all(`SELECT * FROM stock_counts WHERE at>=? AND at<? ORDER BY at`, `${opts.from}T00:00:00`, `${opts.to}T23:59:59.999Z`).map((r) => this.count(r));
    const rows = new Map<string, { locationId: string; locationName: string; period: string; counts: number; missingValue: number; netValue: number; missingQty: number }>();
    const top = new Map<string, { itemId: string; description: string; unit: string; missingQty: number; missingValue: number; vans: Set<string> }>();
    let unpriced = 0;
    for (const c of counts) {
      const day = perthDay(c.at);
      const period = opts.period === "week" ? weekStart(day) : day.slice(0, 7);
      const k = `${c.locationId}|${period}`;
      const row = rows.get(k) || { locationId: c.locationId, locationName: names.get(c.locationId) || c.locationId, period, counts: 0, missingValue: 0, netValue: 0, missingQty: 0 };
      row.counts++;
      row.missingValue = round2(row.missingValue + c.missingValue);
      row.netValue = round2(row.netValue + c.netValue);
      for (const l of c.lines) {
        if (l.variance >= 0) continue;
        row.missingQty = round2(row.missingQty - l.variance);
        if (l.value == null) unpriced++;
        const t = top.get(l.itemId) || { itemId: l.itemId, description: l.description, unit: l.unit, missingQty: 0, missingValue: 0, vans: new Set<string>() };
        t.missingQty = round2(t.missingQty - l.variance);
        t.missingValue = round2(t.missingValue - (l.value || 0));
        t.vans.add(c.locationId);
        top.set(l.itemId, t);
      }
      rows.set(k, row);
    }
    return {
      rows: [...rows.values()].sort((a, b) => b.period.localeCompare(a.period) || b.missingValue - a.missingValue),
      top: [...top.values()].sort((a, b) => b.missingValue - a.missingValue || b.missingQty - a.missingQty).slice(0, 20).map((t) => ({ ...t, vans: t.vans.size })),
      unpriced,
    };
  }
  logStockout(input: { locationId?: string | null; itemId?: string | null; itemText?: string; jobNumber?: string; kind: Stockout["kind"]; minutes?: number | null; note?: string; clientId?: string; at?: string }, staffId: string): Stockout & { duplicate?: boolean } {
    return this.once(input.clientId, () => {
      const issues: Record<string, string> = {};
      let itemText = (input.itemText || "").trim();
      if (input.itemId) itemText = itemText || this.getItem(input.itemId).description;
      if (!itemText) issues.item = "What was missing?";
      if (!["left-site", "supplier-run", "other"].includes(input.kind)) issues.kind = "Pick what happened.";
      if (input.minutes != null && !(Number(input.minutes) >= 0 && Number(input.minutes) <= 600)) issues.minutes = "Minutes lost, 0–600.";
      if (Object.keys(issues).length) throw new ValidationError(issues);
      const id = this.id("so");
      const at = input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : this.now();
      const loc = input.locationId || this.vanFor(staffId)?.id || null;
      this.sql.run(
        `INSERT INTO stock_stockouts (id, at, location_id, staff_id, item_id, item_text, job_number, kind, minutes, note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id, at, loc, staffId, input.itemId || null, itemText.slice(0, 200), (input.jobNumber || "").replace(/^#/, "").slice(0, 20), input.kind, input.minutes == null ? null : Number(input.minutes), (input.note || "").slice(0, 300),
      );
      return this.stockoutRow(this.sql.all(`SELECT * FROM stock_stockouts WHERE id=?`, id)[0]);
    });
  }
  private stockoutRow(r: Row): Stockout {
    return { id: str(r.id), at: str(r.at), locationId: r.location_id ? str(r.location_id) : null, staffId: str(r.staff_id), itemId: r.item_id ? str(r.item_id) : null, itemText: str(r.item_text), jobNumber: str(r.job_number), kind: str(r.kind) as Stockout["kind"], minutes: numOrNull(r.minutes), note: str(r.note) };
  }
  stockouts(opts: { from: string; to: string; locationId?: string }): {
    list: Stockout[]; perVan: { locationId: string | null; locationName: string; trips: number; minutes: number }[]; topItems: { itemText: string; trips: number }[];
  } {
    const names = new Map(this.listLocations(true).map((l) => [l.id, l.name]));
    const p: SqlVal[] = [`${opts.from}T00:00:00`, `${opts.to}T23:59:59.999Z`];
    const list = this.sql.all(`SELECT * FROM stock_stockouts WHERE at>=? AND at<? ${opts.locationId ? "AND location_id=?" : ""} ORDER BY at DESC`, ...p, ...(opts.locationId ? [opts.locationId] : [])).map((r) => this.stockoutRow(r));
    const per = new Map<string, { locationId: string | null; locationName: string; trips: number; minutes: number }>();
    const items = new Map<string, { itemText: string; trips: number }>();
    for (const s of list) {
      const k = s.locationId || "none";
      const row = per.get(k) || { locationId: s.locationId, locationName: s.locationId ? names.get(s.locationId) || s.locationId : "No van", trips: 0, minutes: 0 };
      row.trips++;
      row.minutes += s.minutes || 0;
      per.set(k, row);
      const ik = s.itemId || normKey(s.itemText);
      const it = items.get(ik) || { itemText: s.itemText, trips: 0 };
      it.trips++;
      items.set(ik, it);
    }
    return { list, perVan: [...per.values()].sort((a, b) => b.trips - a.trips), topItems: [...items.values()].sort((a, b) => b.trips - a.trips).slice(0, 15) };
  }

  // ---------- photos ----------
  putPhoto(input: { mime: string; base64: string }, actor: string): { id: string } {
    if (!/^image\/(jpeg|png|webp)$/.test(input?.mime || "")) throw new ValidationError({ photo: "Photos must be JPEG, PNG or WebP." });
    if (!input.base64 || input.base64.length > MAX_PHOTO_B64) throw new ValidationError({ photo: "The photo is too large. Take it again." });
    const id = `ph-${hashId(input.base64.slice(0, 4096) + input.base64.length)}${hashId(input.base64.slice(-4096))}`;
    this.sql.run(`INSERT OR IGNORE INTO stock_photos (id, mime, b64, at, actor) VALUES (?,?,?,?,?)`, id, input.mime, input.base64, this.now(), actor);
    return { id };
  }
  getPhoto(id: string): { mime: string; base64: string } | null {
    const r = this.sql.all(`SELECT mime, b64 FROM stock_photos WHERE id=?`, id)[0];
    return r ? { mime: str(r.mime), base64: str(r.b64) } : null;
  }

  // ---------- tools & test gear ----------
  private tool(r: Row): Tool {
    return {
      id: str(r.id), name: str(r.name), serial: str(r.serial), category: str(r.category), value: numOrNull(r.value), locationId: r.location_id ? str(r.location_id) : null,
      staffId: r.staff_id ? str(r.staff_id) : null, photoId: r.photo_id ? str(r.photo_id) : null, status: str(r.status) as Tool["status"], notes: str(r.notes), lastCheckedAt: r.last_checked_at ? str(r.last_checked_at) : null,
    };
  }
  getTool(id: string): Tool {
    const r = this.sql.all(`SELECT * FROM stock_tools WHERE id=?`, id)[0];
    if (!r) throw Object.assign(new Error("Tool not found."), { status: 404 });
    return this.tool(r);
  }
  listTools(opts: { locationId?: string; staffId?: string; includeRetired?: boolean } = {}): Tool[] {
    const where: string[] = [];
    const p: SqlVal[] = [];
    if (!opts.includeRetired) where.push("status<>'retired'");
    if (opts.locationId && opts.staffId) (where.push("(location_id=? OR staff_id=?)"), p.push(opts.locationId, opts.staffId));
    else if (opts.locationId) (where.push("location_id=?"), p.push(opts.locationId));
    else if (opts.staffId) (where.push("staff_id=?"), p.push(opts.staffId));
    return this.sql.all(`SELECT * FROM stock_tools ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY status DESC, name`, ...p).map((r) => this.tool(r));
  }
  saveTool(input: Partial<Tool> & { name: string; note?: string }, actor: string): Tool {
    const name = (input.name || "").trim();
    const issues: Record<string, string> = {};
    if (!name || name.length > 120) issues.name = "Name the tool.";
    if (input.value != null && (input.value as unknown) !== "" && !(Number(input.value) >= 0)) issues.value = "Value must be 0 or more.";
    if (input.locationId) this.getLocation(input.locationId);
    if (input.status && !["active", "missing", "retired"].includes(input.status)) issues.status = "Unknown status.";
    if (Object.keys(issues).length) throw new ValidationError(issues);
    const value = input.value == null || (input.value as unknown) === "" ? null : round2(Number(input.value));
    if (input.id) {
      const cur = this.getTool(input.id);
      const loc = input.locationId === undefined ? cur.locationId : input.locationId || null;
      const staff = input.staffId === undefined ? cur.staffId : input.staffId || null;
      if (loc !== cur.locationId || staff !== cur.staffId) {
        this.sql.run(`INSERT INTO stock_tool_moves (tool_id, at, from_loc, to_loc, from_staff, to_staff, actor, note) VALUES (?,?,?,?,?,?,?,?)`, cur.id, this.now(), cur.locationId, loc, cur.staffId, staff, actor, (input.note || "").slice(0, 200));
      }
      this.sql.run(
        `UPDATE stock_tools SET name=?, serial=?, category=?, value=?, location_id=?, staff_id=?, photo_id=?, status=?, notes=? WHERE id=?`,
        name, input.serial ?? cur.serial, input.category ?? cur.category, value ?? (input.value === undefined ? cur.value : null), loc, staff, input.photoId === undefined ? cur.photoId : input.photoId, input.status || cur.status, input.notes ?? cur.notes, cur.id,
      );
      return this.getTool(cur.id);
    }
    const id = `tool-${slug(name)}-${hashId(name + this.now() + Math.random()).slice(0, 5)}`;
    this.sql.run(
      `INSERT INTO stock_tools (id, name, serial, category, value, location_id, staff_id, photo_id, status, notes) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, name, (input.serial || "").trim(), input.category || "", value, input.locationId || null, input.staffId || null, input.photoId || null, "active", input.notes || "",
    );
    this.sql.run(`INSERT INTO stock_tool_moves (tool_id, at, from_loc, to_loc, from_staff, to_staff, actor, note) VALUES (?,?,?,?,?,?,?,?)`, id, this.now(), null, input.locationId || null, null, input.staffId || null, actor, "added");
    return this.getTool(id);
  }
  toolHistory(id: string): { at: string; fromLoc: string | null; toLoc: string | null; fromStaff: string | null; toStaff: string | null; actor: string; note: string }[] {
    return this.sql.all(`SELECT * FROM stock_tool_moves WHERE tool_id=? ORDER BY id DESC LIMIT 50`, id).map((r) => ({
      at: str(r.at), fromLoc: r.from_loc ? str(r.from_loc) : null, toLoc: r.to_loc ? str(r.to_loc) : null, fromStaff: r.from_staff ? str(r.from_staff) : null, toStaff: r.to_staff ? str(r.to_staff) : null, actor: str(r.actor), note: str(r.note),
    }));
  }
  /** Monthly tool check. Tools not ticked become "missing" (the route flags them to the office). */
  submitToolCheck(input: { locationId: string; lines: { toolId: string; present: boolean; photoId?: string | null }[]; signedName: string; clientId?: string; at?: string }, actor: string): ToolCheck & { missingTools: Tool[]; duplicate?: boolean } {
    return this.once(input.clientId, () => {
      this.getLocation(input.locationId);
      if (!(input.signedName || "").trim()) throw new ValidationError({ signedName: "Type your name to sign off." });
      if (!input.lines?.length) throw new ValidationError({ lines: "No tools to check." });
      const at = input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : this.now();
      const lines = input.lines.map((l) => {
        const t = this.getTool(l.toolId);
        return { toolId: t.id, name: t.name, present: Boolean(l.present), photoId: l.photoId || null };
      });
      const missingTools: Tool[] = [];
      for (const l of lines) {
        if (l.present) this.sql.run(`UPDATE stock_tools SET last_checked_at=?, status=CASE WHEN status='missing' THEN 'active' ELSE status END, photo_id=COALESCE(?, photo_id) WHERE id=?`, at, l.photoId, l.toolId);
        else {
          this.sql.run(`UPDATE stock_tools SET status='missing' WHERE id=?`, l.toolId);
          missingTools.push(this.getTool(l.toolId));
        }
      }
      const id = this.id("tc");
      const month = perthDay(at).slice(0, 7);
      this.sql.run(`INSERT INTO stock_tool_checks (id, location_id, month, at, actor, signed_name, lines, missing) VALUES (?,?,?,?,?,?,?,?)`, id, input.locationId, month, at, actor, input.signedName.trim().slice(0, 80), JSON.stringify(lines), missingTools.length);
      return { id, locationId: input.locationId, month, at, actor, signedName: input.signedName.trim(), lines, missing: missingTools.length, missingTools };
    });
  }
  listToolChecks(locationId?: string, limit = 12): ToolCheck[] {
    const rows = locationId ? this.sql.all(`SELECT * FROM stock_tool_checks WHERE location_id=? ORDER BY at DESC LIMIT ?`, locationId, limit) : this.sql.all(`SELECT * FROM stock_tool_checks ORDER BY at DESC LIMIT ?`, limit);
    return rows.map((r) => ({ id: str(r.id), locationId: str(r.location_id), month: str(r.month), at: str(r.at), actor: str(r.actor), signedName: str(r.signed_name), lines: JSON.parse(str(r.lines) || "[]"), missing: num(r.missing) }));
  }

  // ---------- monthly van check ----------
  submitVanCheck(input: { locationId: string; photos: VanCheck["photos"]; checklist: Record<string, CheckState>; notes?: string; signedName: string; clientId?: string; at?: string }, actor: string): VanCheck & { duplicate?: boolean } {
    return this.once(input.clientId, () => {
      this.getLocation(input.locationId);
      const issues: Record<string, string> = {};
      if (!(input.signedName || "").trim()) issues.signedName = "Type your name to sign off.";
      for (const side of ["left", "right", "rear"] as const) if (!input.photos?.[side]) issues[side] = `Add the ${side} photo.`;
      for (const c of VAN_CHECKLIST) if (!["ok", "fail", "na"].includes(input.checklist?.[c.key])) issues[c.key] = "Tick OK, Fail or N/A.";
      if (Object.keys(issues).length) throw new ValidationError(issues);
      const at = input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : this.now();
      const id = this.id("vc");
      const checklist = Object.fromEntries(VAN_CHECKLIST.map((c) => [c.key, input.checklist[c.key]]));
      const fails = Object.values(checklist).filter((v) => v === "fail").length;
      const photos = { left: input.photos.left, right: input.photos.right, rear: input.photos.rear };
      this.sql.run(
        `INSERT INTO stock_van_checks (id, location_id, month, at, actor, signed_name, photos, checklist, notes, fails) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id, input.locationId, perthDay(at).slice(0, 7), at, actor, input.signedName.trim().slice(0, 80), JSON.stringify(photos), JSON.stringify(checklist), (input.notes || "").slice(0, 500), fails,
      );
      return this.listVanChecks(input.locationId, 1)[0];
    });
  }
  listVanChecks(locationId?: string, limit = 12): VanCheck[] {
    const rows = locationId ? this.sql.all(`SELECT * FROM stock_van_checks WHERE location_id=? ORDER BY at DESC LIMIT ?`, locationId, limit) : this.sql.all(`SELECT * FROM stock_van_checks ORDER BY at DESC LIMIT ?`, limit);
    return rows.map((r) => ({
      id: str(r.id), locationId: str(r.location_id), month: str(r.month), at: str(r.at), actor: str(r.actor), signedName: str(r.signed_name),
      photos: JSON.parse(str(r.photos) || "{}"), checklist: JSON.parse(str(r.checklist) || "{}"), notes: str(r.notes), fails: num(r.fails),
    }));
  }
  /** Which monthly checks a van still owes this month (for the reminder and the tech's home screen). */
  dueChecks(locationId: string, month: string): { toolCheck: boolean; vanCheck: boolean; tools: number } {
    const tools = num(this.sql.all(`SELECT COUNT(*) AS n FROM stock_tools WHERE location_id=? AND status<>'retired'`, locationId)[0]?.n);
    return {
      tools,
      toolCheck: tools > 0 && !this.sql.all(`SELECT id FROM stock_tool_checks WHERE location_id=? AND month=?`, locationId, month).length,
      vanCheck: !this.sql.all(`SELECT id FROM stock_van_checks WHERE location_id=? AND month=?`, locationId, month).length,
    };
  }
  lastCountAt(locationId: string): string | null {
    const r = this.sql.all(`SELECT MAX(at) AS at FROM stock_counts WHERE location_id=?`, locationId)[0];
    return r?.at ? str(r.at) : null;
  }
}
