import { accountById, accounts, admins, OFFICE } from "@/lib/accounts";
import type { Session } from "@/lib/auth";
import { notifyAdmins } from "@/lib/push/notify";
import { addDays, perthDay } from "@/lib/timesheets/time";
import { ValidationError } from "@/lib/timesheets/types";
import { WORKSHOP_ID } from "./core";
import { buildPickList } from "./wholesaler";
import { runMorningPickList, runRestockReminders, runStockReminder, syncUsage } from "./flow";
import { st } from "./store";
import type { Location, ParRow, RestockReminder, Tool } from "./types";
import { VAN_CHECKLIST } from "./types";

/**
 * Stock RPC handlers. Staff (techs) see only their own van, counts and quantities: never prices, suppliers,
 * values or other vans. Office (admin role or the APP_PIN session) can do everything.
 */
type Body = Record<string, unknown>;
const isAdmin = (s: Session) => s.role === "admin";
const actorOf = (s: Session) => (isAdmin(s) ? `office:${s.name}` : s.staffId);
const forbid = () => Object.assign(new Error("Office only."), { status: 403 });

export function staffPar(p: ParRow): Omit<ParRow, "price" | "supplier"> {
  const { price: _p, supplier: _s, ...rest } = p;
  return rest;
}
export function staffTool(t: Tool): Omit<Tool, "value"> {
  const { value: _v, ...rest } = t;
  return rest;
}

/** The location a session may act on: a tech only their own van; the office any location. */
async function locationFor(s: Session, requested: unknown): Promise<Location> {
  if (isAdmin(s)) {
    if (typeof requested === "string" && requested) return st("getLocation", requested);
    const own = await st("vanFor", s.staffId);
    if (own) return own;
    throw Object.assign(new ValidationError({ locationId: "No vehicle assigned to you. Choose a van or the workshop to view." }), { noVehicle: true });
  }
  const own = await st("vanFor", s.staffId);
  if (!own) throw Object.assign(new Error("No van is assigned to you yet. Ask the office to assign one."), { status: 404 });
  if (typeof requested === "string" && requested && requested !== own.id) throw Object.assign(new Error("You can only see your own van."), { status: 403 });
  return own;
}

export async function staffGet(s: Session, op: string, q: URLSearchParams): Promise<unknown> {
  if (op === "me") {
    let loc: Location | null = null;
    try {
      loc = await locationFor(s, q.get("location"));
    } catch (e) {
      if ((e as { status?: number }).status === 403) throw e;
    }
    // Office can look at any van or the workshop; nobody without a vehicle is made to pick one.
    const vans = isAdmin(s) ? (await st("listLocations")).filter((l) => l.kind === "van" || l.kind === "workshop").map((l) => ({ id: l.id, name: l.name, kind: l.kind, staffName: l.staffId ? accountById(l.staffId)?.name || "" : "" })) : [];
    const ownVan = await st("vanFor", s.staffId);
    if (!loc) return { van: null, vans, admin: isAdmin(s), ownVan: null };
    const month = perthDay().slice(0, 7);
    const pars = await st("listPars", loc.id);
    const tools = await st("listTools", { locationId: loc.id, staffId: loc.staffId || undefined });
    const counts = await st("listCounts", { locationId: loc.id, limit: 5 });
    const pick = await st("pickList");
    return {
      admin: isAdmin(s),
      vans,
      ownVan: ownVan ? { id: ownVan.id, name: ownVan.name } : null,
      van: { id: loc.id, name: loc.name, kind: loc.kind, staffName: loc.staffId ? accountById(loc.staffId)?.name || "" : "" },
      pars: isAdmin(s) ? pars : pars.map(staffPar),
      transfers: await st("listTransfers", { locationId: loc.id, status: "pending" }),
      pending: (await st("listPending", { locationId: loc.id, status: ["pending"] })).map((p) => ({ id: p.id, jobNumber: p.jobNumber, name: p.name, description: p.description, itemId: p.itemId, qty: p.qty, at: p.at })),
      tools: isAdmin(s) ? tools : tools.map(staffTool),
      due: await st("dueChecks", loc.id, month),
      lastCountAt: await st("lastCountAt", loc.id),
      counts: counts.map((c) => (isAdmin(s) ? c : { ...c, missingValue: undefined, netValue: undefined, lines: c.lines.map((l) => ({ ...l, value: null })) })),
      vanChecks: await st("listVanChecks", loc.id, 2),
      frequent: await st("frequentItems", loc.id, 8),
      tomorrow: (pick.vans.find((v) => v.locationId === loc.id)?.lines || []).map((l) => ({ itemId: l.itemId, description: l.description, unit: l.unit, need: l.need })),
      checklist: VAN_CHECKLIST,
      reminders: (await st("listReminders", { locationId: loc.id })).map(staffReminder),
    };
  }
  if (op === "reminders") {
    const own = await st("vanFor", s.staffId);
    const scope = isAdmin(s) ? undefined : own ? [own.id] : [];
    const active = await st("listReminders", { locationIds: scope });
    const closed = await st("listReminders", { locationIds: scope, status: "closed", limit: 15 });
    const set = await st("getRestockSettings");
    return {
      admin: isAdmin(s),
      van: own ? { id: own.id, name: own.name } : null,
      reminders: active.map(staffReminder),
      closed: closed.map(staffReminder),
      schedule: { enabled: set.enabled, intervalHours: set.intervalHours, startHour: set.startHour, endHour: set.endHour, days: set.days },
    };
  }
  if (op === "wholesaler") return buildPickList(s.staffId, { ai: q.get("ai") !== "0" });
  if (op === "reminder-count") {
    const own = await st("vanFor", s.staffId);
    return { open: await st("reminderCount", isAdmin(s) ? null : own ? [own.id] : []) };
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

/** What the phone sees of a reminder: who did what, no prices. */
export function staffReminder(r: RestockReminder) {
  const who = (id: string | null) => (!id ? "" : id.startsWith("office:") ? id.slice(7) : id.startsWith("auto:") ? "auto" : accountById(id)?.name || "");
  return { ...r, createdByName: who(r.createdBy), resolvedByName: who(r.resolvedBy), driverName: r.driverId ? accountById(r.driverId)?.name || "" : "" };
}

/** Push anyone who now has a new reminder (inside the office window). Never fails the request. */
async function pushRestock(): Promise<void> {
  await st("clockNow").then((t) => runRestockReminders(new Date(t))).catch(() => undefined);
}

/** A reminder for a van: that van's driver or the office. The workshop: anyone may raise; the office resolves. */
async function reminderLocation(s: Session, requested: unknown): Promise<Location> {
  if (requested === WORKSHOP_ID) return st("getLocation", WORKSHOP_ID);
  return locationFor(s, requested);
}

export async function staffPost(s: Session, op: string, b: Body): Promise<unknown> {
  const actor = actorOf(s);
  const out = await staffPostInner(s, op, b, actor);
  // Stock moves can raise or close reminders (hit 0 / below min / restocked): push whoever has something new.
  if (["count", "adjust", "confirm-transfer", "pending", "remind"].includes(op)) await pushRestock();
  return out;
}

async function staffPostInner(s: Session, op: string, b: Body, actor: string): Promise<unknown> {
  switch (op) {
    case "grabbed": {
      const loc = await locationFor(s, b.locationId);
      return st("receivePurchase", { locationId: loc.id, lines: (b.lines as { itemId: string; qty: number }[]) || [], note: "wholesaler pick list", clientId: b.clientId as string, at: b.at as string }, actor);
    }
    case "remind": {
      const loc = await reminderLocation(s, b.locationId);
      const r = await st("raiseReminder", { locationId: loc.id, itemId: String(b.itemId || ""), kind: b.kind === "low" ? "low" : "out", note: (b.note as string) || "", clientId: b.clientId as string }, actor);
      return staffReminder(r);
    }
    case "resolve-reminder": {
      const r = await st("getReminder", String(b.id || ""));
      if (!isAdmin(s)) {
        const own = await st("vanFor", s.staffId);
        if (!own || own.id !== r.locationId) throw Object.assign(new Error("Only the van's driver or the office can close this one."), { status: 403 });
      }
      const action = b.action === "ordered" ? "ordered" : b.action === "cancel" && isAdmin(s) ? "cancel" : "restocked";
      const qty = b.qty == null || b.qty === "" ? null : Number(b.qty);
      return staffReminder(await st("resolveReminder", r.id, { action, qty, until: b.until as string, clientId: b.clientId as string }, actor));
    }
    case "count": {
      const loc = await locationFor(s, b.locationId);
      const r = await st("submitCount", { locationId: loc.id, counts: b.counts as { itemId: string; qty: number }[], signedName: String(b.signedName || ""), clientId: b.clientId as string, at: b.at as string }, actor);
      return isAdmin(s) ? r : { ...r, missingValue: undefined, netValue: undefined, lines: r.lines.map((l) => ({ ...l, value: null })) };
    }
    case "adjust": {
      const loc = await locationFor(s, b.locationId);
      return st("adjust", { locationId: loc.id, itemId: String(b.itemId), qty: Number(b.qty), kind: (b.kind as "used") || "used", jobNumber: b.jobNumber as string, note: b.note as string, clientId: b.clientId as string, at: b.at as string }, actor);
    }
    case "confirm-transfer": {
      const t = await st("getTransfer", String(b.id));
      if (!isAdmin(s)) {
        const own = await st("vanFor", s.staffId);
        if (!own || own.id !== t.toId) throw Object.assign(new Error("This restock isn't for your van."), { status: 403 });
      }
      return st("confirmTransfer", t.id, (b.lines as { itemId: string; qty: number }[]) || null, actor, b.clientId as string);
    }
    case "pending": {
      const p = (await st("listPending", { status: ["pending"] })).find((x) => x.id === b.id);
      if (!p) throw Object.assign(new Error("Suggestion not found."), { status: 404 });
      if (!isAdmin(s)) {
        const own = await st("vanFor", s.staffId);
        if (!own || own.id !== p.locationId) throw Object.assign(new Error("Not your van."), { status: 403 });
      }
      return st("resolvePending", p.id, b.action === "dismiss" ? "dismiss" : "confirm", actor, { qty: b.qty == null ? undefined : Number(b.qty) });
    }
    case "stockout": {
      let locationId: string | null = null;
      try {
        locationId = (await locationFor(s, b.locationId)).id;
      } catch {
        locationId = null;
      }
      return st("logStockout", { locationId, itemId: (b.itemId as string) || null, itemText: b.itemText as string, jobNumber: b.jobNumber as string, kind: b.kind as "left-site", minutes: b.minutes == null || b.minutes === "" ? null : Number(b.minutes), note: b.note as string, clientId: b.clientId as string, at: b.at as string }, s.staffId);
    }
    case "photo":
      return st("putPhoto", { mime: String(b.mime || ""), base64: String(b.base64 || "") }, actor);
    case "tool-check": {
      const loc = await locationFor(s, b.locationId);
      const r = await st("submitToolCheck", { locationId: loc.id, lines: b.lines as { toolId: string; present: boolean }[], signedName: String(b.signedName || ""), clientId: b.clientId as string, at: b.at as string }, actor);
      if (r.missingTools?.length && !r.duplicate) {
        await notifyAdmins({ title: "Tools missing", body: `${loc.name}: ${r.missingTools.map((t) => t.name).join(", ")} not found at the monthly tool check.`, url: "/admin/stock/tools", tag: `tools-${r.id}` }, "stock-tools").catch(() => undefined);
      }
      return { ...r, missingTools: r.missingTools?.map(staffTool) };
    }
    case "van-check": {
      const loc = await locationFor(s, b.locationId);
      const r = await st("submitVanCheck", { locationId: loc.id, photos: b.photos as Record<string, string>, checklist: b.checklist as Record<string, "ok">, notes: b.notes as string, signedName: String(b.signedName || ""), clientId: b.clientId as string, at: b.at as string }, actor);
      if (r.fails && !r.duplicate) {
        const failed = VAN_CHECKLIST.filter((c) => r.checklist[c.key] === "fail").map((c) => c.label.split(/[,:]/)[0]);
        await notifyAdmins({ title: "Van check: items failed", body: `${loc.name}: ${failed.join("; ")}`, url: "/admin/stock/checks", tag: `vc-${r.id}` }, "stock-vancheck").catch(() => undefined);
      }
      return r;
    }
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

const staffList = () => accounts().filter((a) => a.role === "staff" || a.timesheet).map((a) => ({ id: a.id, name: a.name }));

export async function adminGet(s: Session, op: string, q: URLSearchParams): Promise<unknown> {
  if (!isAdmin(s)) throw forbid();
  const today = perthDay();
  const from = q.get("from") || addDays(today, -90);
  const to = q.get("to") || today;
  switch (op) {
    case "overview": {
      const locations = await st("listLocations", true);
      return {
        locations: locations.map((l) => ({ ...l, staffName: l.staffId ? accountById(l.staffId)?.name || l.staffId : "" })),
        staff: staffList(),
        restock: await st("restock"),
        settings: await st("getSettings"),
        suppliers: await st("listSuppliers"),
        pendingCount: (await st("listPending", { status: ["pending", "nolocation"] })).length,
        unmatchedCount: (await st("unmatched")).length,
      };
    }
    case "pars":
      return { pars: await st("listPars", String(q.get("location") || WORKSHOP_ID)), location: await st("getLocation", String(q.get("location") || WORKSHOP_ID)) };
    case "items":
      return st("searchItems", { q: q.get("q") || "", supplier: q.get("supplier") || undefined, source: q.get("source") || undefined, limit: Number(q.get("limit") || 50), offset: Number(q.get("offset") || 0) });
    case "orders":
      return { orders: await st("listOrders", { supplier: q.get("supplier") || undefined, status: q.get("status") || undefined }), suppliers: await st("listSuppliers") };
    case "order":
      return { order: await st("getOrder", String(q.get("id"))), suppliers: await st("listSuppliers"), settings: await st("getSettings") };
    case "usage":
      return { pending: await st("listPending", { status: (q.get("status") || "pending,nolocation").split(",") }), unmatched: await st("unmatched"), locations: await st("listLocations") };
    case "location":
      return {
        location: await st("getLocation", String(q.get("id"))),
        moves: await st("moves", String(q.get("id")), 80),
        counts: await st("listCounts", { locationId: String(q.get("id")), limit: 20 }),
        transfers: await st("listTransfers", { locationId: String(q.get("id")) }),
        restockLines: await st("restockLines", String(q.get("id"))),
      };
    case "count":
      return st("getCount", String(q.get("id")));
    case "reports": {
      const period = q.get("period") === "week" ? "week" : "month";
      return {
        from, to, period,
        shrinkage: await st("shrinkage", { from, to, period }),
        stockouts: await st("stockouts", { from, to }),
        counts: await st("listCounts", { limit: 30 }),
        locations: await st("listLocations", true),
        staff: staffList(),
      };
    }
    case "tools": {
      const tools = await st("listTools", { includeRetired: q.get("retired") === "1" });
      return { tools, locations: await st("listLocations"), staff: staffList(), checks: await st("listToolChecks", undefined, 30) };
    }
    case "tool-history":
      return st("toolHistory", String(q.get("id")));
    case "checks":
      return { checks: await st("listVanChecks", q.get("location") || undefined, 24), locations: await st("listLocations"), checklist: VAN_CHECKLIST };
    case "picklist":
      return st("pickList");
    case "pick-preview":
      return runMorningPickList(new Date(), { dryRun: true, force: true });
    case "job-kits":
      return { kits: await st("getJobKits"), settings: await st("getWholesalerSettings") };
    case "restock-settings":
      return { settings: await st("getRestockSettings"), office: [...admins(), OFFICE].map((a) => ({ id: a.id, name: a.name })) };
    case "restock-preview": {
      // Dry run only. ?at= previews another time (e.g. the next weekday 9 am) for the office settings page.
      const at = q.get("at");
      const r = await runRestockReminders(at && !Number.isNaN(Date.parse(at)) ? new Date(at) : new Date(), { dryRun: true });
      return { ...r, pushes: r.pushes.map((p) => ({ ...p, name: accountById(p.staffId)?.name || (p.staffId === OFFICE.id ? OFFICE.name : p.staffId) })) };
    }
    case "reminders":
      return { reminders: (await st("listReminders", { status: "active" })).map(staffReminder), closed: (await st("listReminders", { status: "closed", limit: 30 })).map(staffReminder) };
    case "reminder-preview":
      return runStockReminder(new Date(), { dryRun: true, force: true });
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

export async function adminPost(s: Session, op: string, b: Body): Promise<unknown> {
  if (!isAdmin(s)) throw forbid();
  const actor = actorOf(s);
  switch (op) {
    case "location":
      if (b.staffId && !accountById(String(b.staffId))) throw new ValidationError({ staffId: "Unknown staff member." });
      return st("saveLocation", { id: b.id as string, name: String(b.name || ""), staffId: (b.staffId as string) || null, archived: Boolean(b.archived), address: b.address as string, applyKit: b.applyKit !== false });
    case "apply-kit":
      return st("applyKit", String(b.locationId));
    case "item":
      return st("saveItem", b as never);
    case "catalogue":
      if (!Array.isArray(b.rows)) throw new ValidationError({ rows: "Body must be {rows:[…]}." });
      return st("putCatalogue", b.rows as never, b.replace !== false);
    case "pars":
      return st("savePars", String(b.locationId), b.pars as never);
    case "pars-csv":
      return st("importParsCsv", String(b.csv || ""), { replace: Boolean(b.replace), dryRun: Boolean(b.dryRun), suggested: Boolean(b.suggested) });
    case "transfer":
      return st("createTransfer", { fromId: String(b.fromId || WORKSHOP_ID), toId: String(b.toId), lines: b.lines as never, note: b.note as string }, actor);
    case "cancel-transfer":
      return st("cancelTransfer", String(b.id));
    case "create-orders":
      return st("createOrders", { lines: b.lines as never, delivery: b.delivery as string, notes: b.notes as string }, actor);
    case "order":
      return st("updateOrder", String(b.id), b as never);
    case "receive":
      return st("receiveOrder", String(b.id), b.lines as never, actor, b.clientId as string);
    case "supplier":
      return st("saveSupplier", b as never);
    case "settings":
      return st("saveSettings", b as never);
    case "restock-settings":
      return st("saveRestockSettings", b.settings as never);
    case "job-kits":
      return { kits: b.reset ? await st("saveJobKits", null) : b.kits ? await st("saveJobKits", b.kits as never) : await st("getJobKits"), settings: b.settings ? await st("saveWholesalerSettings", b.settings as never) : await st("getWholesalerSettings") };
    case "map":
      return st("mapMaterial", String(b.key), String(b.itemId), actor);
    case "ignore-unmatched":
      return st("ignoreAllUnmatched", actor);
    case "pending":
      return st("resolvePending", String(b.id), b.action === "dismiss" ? "dismiss" : "confirm", actor, { qty: b.qty == null ? undefined : Number(b.qty), locationId: b.locationId as string });
    case "sync-usage":
      return syncUsage();
    case "tool":
      if (b.staffId && !accountById(String(b.staffId))) throw new ValidationError({ staffId: "Unknown staff member." });
      return st("saveTool", b as never, actor);
    case "adjust":
      return st("adjust", { locationId: String(b.locationId), itemId: String(b.itemId), qty: Number(b.qty), kind: (b.kind as "adjust") || "adjust", note: b.note as string, clientId: b.clientId as string }, actor);
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}
