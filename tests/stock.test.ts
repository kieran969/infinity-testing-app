import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cookieName, sessionCookie } from "@/lib/auth";
import { accountById } from "@/lib/accounts";
import { needToTarget, StockCore, WORKSHOP_ID } from "@/lib/stock/core";
import { useLocalStock } from "@/lib/stock/store";
import { parseCsv, toCsv } from "@/lib/stock/csv";
import { runMorningPickList, runStockReminder, syncUsage } from "@/lib/stock/flow";
import { MOCK_USAGE } from "@/lib/stock/sm8";
import { TimesheetCore, type SqlLike } from "@/lib/timesheets/core";
import { useLocalStore } from "@/lib/timesheets/store";
import { renderBinLabels, renderPurchaseOrder } from "@/lib/pdf/stock";
import { SUGGESTED_VAN_KIT } from "@/config/stock/van-kit";
import { GET as staffGET, POST as staffPOST } from "@/app/api/stock/route";
import { GET as adminGET, POST as adminPOST } from "@/app/api/admin/stock/route";
import { GET as fileGET } from "@/app/api/admin/stock/file/route";
import { GET as meGET } from "@/app/api/me/route";

function sqlite(): SqlLike {
  const db = new DatabaseSync(":memory:");
  return {
    all: (q, ...p) => db.prepare(q).all(...(p as never[])) as never,
    run: (q, ...p) => {
      if (!p.length && /^\s*CREATE/i.test(q)) {
        db.exec(q);
        return { changes: 0 };
      }
      const r = db.prepare(q).run(...(p as never[]));
      return { changes: Number(r.changes) };
    },
  };
}

// Fake catalogue rows only (the real supplier price list is never in the repo).
const CATALOGUE = [
  { supplier: "Acme Wholesale", sku: "AC-ISO-4P", description: "Isolator DC 4P 1200V roof", price: 40, category: "DC isolation" },
  { supplier: "Acme Wholesale", sku: "AC-MC4", description: "MC4 pair", price: 2.5 },
  { supplier: "Beta Electrical", sku: "BE-CB-20", description: "Breaker 1P 20A", price: 9.9 },
  { supplier: "Beta Electrical", sku: "BE-NOPRICE", description: "Gland 20mm", price: null },
];

let core: StockCore;
let sqliteShared: SqlLike;
let tsCore: TimesheetCore;
let nowMs = Date.parse("2026-12-04T06:00:00Z"); // Fri 14:00 Perth
const staff = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` });
const other = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("alex-sample")!)}` });
const admin = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` });
const post = (url: string, h: Record<string, string>, body: unknown) => new Request(url, { method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const A = "http://x/api/admin/stock";
const S = "http://x/api/stock";

beforeEach(() => {
  nowMs = Date.parse("2026-12-04T06:00:00Z");
  sqliteShared = sqlite();
  core = new StockCore(sqliteShared, () => new Date(nowMs));
  tsCore = new TimesheetCore(sqlite(), () => new Date(nowMs));
  useLocalStock(core);
  useLocalStore(tsCore);
});
afterEach(() => {
  useLocalStock(null);
  useLocalStore(null);
});

function van(staffId: string | null = "sam-example") {
  return core.saveLocation({ name: "Van 1", staffId });
}

describe("stock maths", () => {
  it("needs target − qty only when under min", () => {
    expect(needToTarget(5, 4, 10)).toBe(0);
    expect(needToTarget(4, 4, 10)).toBe(6); // hitting min triggers a restock
    expect(needToTarget(0, 0, 5)).toBe(0); // min 0 = never
    expect(needToTarget(3, 4, 10)).toBe(7);
    expect(needToTarget(null, 2, 6)).toBe(6);
    expect(needToTarget(0, 0, 0)).toBe(0);
  });
  it("CSV round-trips quotes, commas, newlines and neutralises formulas", () => {
    const csv = toCsv([["a", "b,c", 'd "q"'], ["=SUM(A1)", "-5", "x\ny"]]);
    expect(parseCsv(csv)).toEqual([["a", "b,c", 'd "q"'], ["'=SUM(A1)", "-5", "x\ny"]]);
  });
});

describe("locations, catalogue and pars", () => {
  it("seeds the Workshop and applies the suggested kit to a new van", () => {
    expect(core.listLocations().map((l) => l.id)).toContain(WORKSHOP_ID);
    const v = van();
    const pars = core.listPars(v.id);
    expect(pars).toHaveLength(SUGGESTED_VAN_KIT.length);
    expect(pars.every((p) => p.suggested)).toBe(true);
    expect(core.vanFor("sam-example")?.id).toBe(v.id);
    // re-assigning the tech to another van unassigns the first
    const v2 = core.saveLocation({ name: "Van 2", staffId: "sam-example", applyKit: false });
    expect(core.vanFor("sam-example")?.id).toBe(v2.id);
    expect(core.getLocation(v.id).staffId).toBeNull();
    expect(() => core.saveLocation({ id: WORKSHOP_ID, name: "Workshop", archived: true })).toThrow(/archived/);
  });
  it("uploads the catalogue idempotently and deactivates dropped rows", () => {
    expect(core.putCatalogue(CATALOGUE)).toMatchObject({ added: 4, updated: 0 });
    expect(core.putCatalogue(CATALOGUE.slice(0, 3))).toMatchObject({ added: 0, updated: 3, deactivated: 1 });
    expect(core.searchItems({ q: "gland", source: "catalogue" }).total).toBe(0);
    expect(core.searchItems({ q: "isolator 4p" }).items[0].price).toBe(40);
    const custom = core.saveItem({ description: "Cable 6mm per metre", unit: "m", supplier: "Acme Wholesale", price: 3.2 });
    expect(custom.id).toMatch(/^cus-/);
  });
  it("edits pars (clears suggested), validates, and round-trips CSV", () => {
    const v = van();
    const kitId = "kit-mc4-pair";
    core.savePars(v.id, [{ itemId: kitId, min: 6, target: 12, bin: "l2-b3" }]);
    const p = core.listPars(v.id).find((x) => x.itemId === kitId)!;
    expect(p).toMatchObject({ min: 6, target: 12, bin: "L2-B3", suggested: false });
    expect(core.listPars(v.id)[0].itemId).toBe(kitId); // binned items sort first (van order)
    expect(() => core.savePars(v.id, [{ itemId: kitId, min: 5, target: 2 }])).toThrow(/Target/);
    const csv = core.parsCsv();
    expect(csv.split("\r\n")[0]).toBe("location,item_id,sku,description,unit,min,target,bin,supplier,suggested,remove");
    expect(csv).toContain("Van 1");
    const edited = csv.replace(/(Van 1,kit-mc4-pair,[^\r]*?),6,12,L2-B3,/, "$1,8,16,L1-A1,");
    const r = core.importParsCsv(edited + "Nowhere,kit-mc4-pair,,,,1,2,\r\n");
    expect(r.issues).toEqual([expect.stringMatching(/unknown location/)]);
    expect(core.listPars(v.id).find((x) => x.itemId === kitId)).toMatchObject({ min: 8, target: 16, bin: "L1-A1" });
  });
  it("imports the office par CSV format: sku/description matching, new items, aliases, preview, replace", () => {
    core.putCatalogue(CATALOGUE);
    const csv = [
      "\uFEFFLocation;Item/SKU;Description;Unit;Min;Target;Bin",
      "hiace;AC-MC4;MC4 pair;pair;10;20;l1-a1",
      "Hiace;;Breaker 1P 20A;each;4;8;L1-A2",
      'Hiace;;"Cable 2.5mm TPS";m;"20 m";100;L3',
      "Hiace;;Hose clamps;box;2;1;",
      "iLoad;AC-MC4;;pair;5;10;",
      "Ute;AC-MC4;;;1;2;",
    ].join("\n");
    const preview = core.importParsCsv(csv, { dryRun: true, replace: true });
    expect(preview.plan.map((p) => p.action)).toEqual(["add", "add", "create-item", "create-item", "add"]);
    expect(preview.created).toBe(2);
    expect(preview.issues).toEqual([expect.stringMatching(/unit changes from "each" to "pair"/), expect.stringMatching(/target 1 is below min 2/), expect.stringMatching(/unknown location "Ute"/)]);
    expect(preview.locations.map((l) => l.dropped)).toEqual([SUGGESTED_VAN_KIT.length, SUGGESTED_VAN_KIT.length]);
    expect(core.listPars("van-hiace").length).toBe(SUGGESTED_VAN_KIT.length); // dry run saved nothing
    const r = core.importParsCsv(csv, { replace: true });
    expect(r).toMatchObject({ saved: 5, created: 2, removed: 2 * SUGGESTED_VAN_KIT.length });
    const hiace = core.listPars("van-hiace");
    expect(hiace.map((p) => [p.description, p.min, p.target, p.bin, p.unit])).toEqual([
      ["MC4 pair", 10, 20, "L1-A1", "pair"],
      ["Breaker 1P 20A", 4, 8, "L1-A2", "each"],
      ["Cable 2.5mm TPS", 20, 100, "L3", "m"],
      ["Hose clamps", 2, 2, "", "box"],
    ]);
    expect(core.listPars("van-iload").length).toBe(1);
    expect(core.listPars("van-transit").length).toBe(SUGGESTED_VAN_KIT.length); // vans not in the file are untouched
    expect(hiace.every((p) => !p.suggested)).toBe(true);
    core.importParsCsv(csv, { replace: true, suggested: true });
    expect(core.listPars("van-hiace").every((p) => p.suggested)).toBe(true);
    // re-import is stable (matches the created custom items by description)
    expect(core.importParsCsv(csv, { replace: true })).toMatchObject({ created: 0, saved: 5, removed: 0 });
  });
  it("seeds the real vehicles once, unassigned", () => {
    const names = core.listLocations().map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(["Workshop", "Hiace", "iLoad", "Transit", "Isuzu truck", "Hilux workmate"]));
    expect(core.listLocations().filter((l) => l.kind === "van").every((l) => l.staffId === null)).toBe(true);
    core.saveLocation({ id: "van-transit", name: "Transit", archived: true });
    expect(new StockCore(sqliteShared, () => new Date(nowMs)).listLocations().map((l) => l.name)).not.toContain("Transit");
  });
});

describe("counts, shrinkage and moves", () => {
  it("first count is a baseline; later variance = counted − (last count + in − used)", () => {
    core.putCatalogue(CATALOGUE);
    const v = van();
    const mc4 = core.searchItems({ source: "catalogue" }).items.find((i) => i.sku === "AC-MC4")!.id;
    core.savePars(v.id, [{ itemId: mc4, min: 10, target: 20 }]);
    const c1 = core.submitCount({ locationId: v.id, counts: [{ itemId: mc4, qty: 12 }], signedName: "Sam Example", clientId: "c1" }, "sam-example");
    expect(c1.baseline).toBe(true);
    expect(c1.lines[0].variance).toBe(0);
    // restock 8 from workshop, use 4 on a job
    core.adjust({ locationId: WORKSHOP_ID, itemId: mc4, qty: 50, kind: "found" }, "office");
    const t = core.createTransfer({ fromId: WORKSHOP_ID, toId: v.id, lines: [{ itemId: mc4, qty: 8 }] }, "office");
    core.confirmTransfer(t.id, null, "sam-example");
    core.adjust({ locationId: v.id, itemId: mc4, qty: 4, kind: "used", jobNumber: "10520" }, "sam-example");
    nowMs += 86400_000;
    const c2 = core.submitCount({ locationId: v.id, counts: [{ itemId: mc4, qty: 13 }], signedName: "Sam Example", clientId: "c2" }, "sam-example");
    expect(c2.lines[0]).toMatchObject({ expected: 16, counted: 13, variance: -3, value: -7.5 });
    expect(c2).toMatchObject({ missingValue: 7.5, netValue: -7.5, signedName: "Sam Example", baseline: false });
    expect(core.levels(WORKSHOP_ID).find((l) => l.itemId === mc4)?.qty).toBe(42);
    // offline replay of the same count does nothing
    const again = core.submitCount({ locationId: v.id, counts: [{ itemId: mc4, qty: 99 }], signedName: "Sam Example", clientId: "c2" }, "sam-example");
    expect(again).toMatchObject({ duplicate: true, id: c2.id });
    expect(core.levels(v.id)[0].qty).toBe(13);
    const rep = core.shrinkage({ from: "2026-12-01", to: "2026-12-31", period: "month" });
    expect(rep.rows[0]).toMatchObject({ locationName: "Van 1", period: "2026-12", missingValue: 7.5, missingQty: 3 });
    expect(rep.top[0]).toMatchObject({ itemId: mc4, missingQty: 3, missingValue: 7.5, vans: 1 });
    expect(() => core.submitCount({ locationId: v.id, counts: [{ itemId: mc4, qty: 1 }], signedName: " " }, "x")).toThrow(/sign off/);
  });
  it("transfer confirm uses received quantities and can't be confirmed twice", () => {
    const v = van();
    const t = core.createTransfer({ fromId: WORKSHOP_ID, toId: v.id, lines: [{ itemId: "kit-mc4-pair", qty: 10 }] }, "office");
    core.confirmTransfer(t.id, [{ itemId: "kit-mc4-pair", qty: 7 }], "sam-example");
    expect(core.levels(v.id)[0].qty).toBe(7);
    expect(core.levels(WORKSHOP_ID)[0].qty).toBe(-7);
    expect(() => core.confirmTransfer(t.id, null, "sam-example")).toThrow(/already done/);
  });
});

describe("restock and purchase orders", () => {
  it("dashboard lists under-min lines; orders group by supplier with overrides, PO numbers, receiving", () => {
    core.putCatalogue(CATALOGUE);
    const items = core.searchItems({ source: "catalogue" }).items;
    const iso = items.find((i) => i.sku === "AC-ISO-4P")!, mc4 = items.find((i) => i.sku === "AC-MC4")!, cb = items.find((i) => i.sku === "BE-CB-20")!;
    core.savePars(WORKSHOP_ID, [{ itemId: iso.id, min: 2, target: 5 }, { itemId: mc4.id, min: 20, target: 50 }, { itemId: cb.id, min: 5, target: 10 }]);
    core.adjust({ locationId: WORKSHOP_ID, itemId: cb.id, qty: 6, kind: "found" }, "office");
    const dash = core.restock();
    expect(dash.map((d) => [d.sku, d.need])).toEqual(expect.arrayContaining([["AC-ISO-4P", 5], ["AC-MC4", 50]]));
    expect(dash.find((d) => d.sku === "BE-CB-20")).toBeUndefined();
    const orders = core.createOrders({ lines: [{ itemId: iso.id, qty: 5 }, { itemId: mc4.id, qty: 50, supplier: "Beta Electrical" }, { itemId: cb.id, qty: 4 }] }, "office");
    expect(orders.map((o) => [o.po, o.supplier, o.lines.length])).toEqual([["INF-PO-1001", "Acme Wholesale", 1], ["INF-PO-1002", "Beta Electrical", 2]]);
    expect(orders[0]).toMatchObject({ status: "draft", total: 200, delivery: "Workshop" });
    expect(core.restock().find((d) => d.sku === "AC-ISO-4P")?.onOrder).toBe(5);
    const o = core.updateOrder(orders[0].id, { status: "sent" });
    expect(o.sentAt).toBeTruthy();
    const part = core.receiveOrder(o.id, [{ lineId: o.lines[0].id, qty: 3 }], "office", "rcv-1");
    expect(part.status).toBe("part_received");
    expect(core.receiveOrder(o.id, [{ lineId: o.lines[0].id, qty: 3 }], "office", "rcv-1")).toMatchObject({ duplicate: true });
    const done = core.receiveOrder(o.id, [{ lineId: o.lines[0].id, qty: 2 }], "office");
    expect(done.status).toBe("received");
    expect(core.levels(WORKSHOP_ID).find((l) => l.itemId === iso.id)?.qty).toBe(5);
    expect(() => core.updateOrder(o.id, { status: "draft" })).toThrow(/Can't change/);
    expect(core.listOrders({ supplier: "Beta Electrical" })).toHaveLength(1);
    expect(core.orderCsv(orders[1].id)).toContain("INF-PO-1002,Beta Electrical,AC-MC4");
  });
  it("renders PO and bin-label PDFs", async () => {
    core.putCatalogue(CATALOGUE);
    const items = core.searchItems({ source: "catalogue" }).items;
    const [o] = core.createOrders({ lines: [{ itemId: items[0].id, qty: 2 }] }, "office");
    const pdf = await renderPurchaseOrder(o, { email: "orders@example.com", account: "ACC1" }, new Date(nowMs));
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    const v = van();
    const labels = await renderBinLabels("Van 1", core.listPars(v.id));
    expect(labels.length).toBeGreaterThan(1000);
  });
});

describe("ServiceM8 usage (mock, read-only)", () => {
  it("creates pending deductions for the assigned tech's van, maps unmatched names, confirm deducts", async () => {
    core.putCatalogue(CATALOGUE);
    const v = van();
    const r = await syncUsage(new Date(nowMs));
    expect(r).toMatchObject({ added: MOCK_USAGE.length, matched: 3, unmatched: 1, skipped: "" });
    expect((await syncUsage(new Date(nowMs))).added).toBe(0); // same lines are not re-added
    const pending = core.listPending({ locationId: v.id, status: ["pending"] });
    expect(pending.map((p) => p.itemId).sort()).toEqual(expect.arrayContaining(["kit-mc4-pair", "kit-pv-cable-4-red"]));
    const un = core.unmatched();
    expect(un[0].name).toMatch(/Installation/);
    core.mapMaterial(un[0].key, "ignore", "office");
    expect(core.unmatched()).toHaveLength(0);
    const mc = pending.find((p) => p.itemId === "kit-mc4-pair")!;
    core.resolvePending(mc.id, "confirm", "sam-example");
    expect(core.levels(v.id).find((l) => l.itemId === "kit-mc4-pair")?.qty).toBe(-4);
    expect(() => core.resolvePending(mc.id, "confirm", "sam-example")).toThrow(/Already/);
  });
});

describe("stockouts, tools and van checks", () => {
  it("logs stockouts per van and reports return trips", () => {
    const v = van();
    core.logStockout({ itemText: "Breaker 2P 40A", jobNumber: "#10520", kind: "supplier-run", minutes: 45, clientId: "so1" }, "sam-example");
    core.logStockout({ itemText: "Breaker 2P 40A", jobNumber: "#10520", kind: "supplier-run", minutes: 45, clientId: "so1" }, "sam-example");
    core.logStockout({ itemId: "kit-mc4-pair", kind: "left-site" }, "sam-example");
    const r = core.stockouts({ from: "2026-12-01", to: "2026-12-31" });
    expect(r.perVan).toEqual([{ locationId: v.id, locationName: "Van 1", trips: 2, minutes: 45 }]);
    expect(r.list.find((x) => x.itemText.startsWith("Breaker"))?.jobNumber).toBe("10520");
    expect(() => core.logStockout({ kind: "left-site" }, "sam-example")).toThrow(/missing/);
  });
  it("tool register logs transfers; a monthly check flags missing tools", () => {
    const v = van();
    const v2 = core.saveLocation({ name: "Van 2", staffId: "alex-sample", applyKit: false });
    const tool = core.saveTool({ name: "Insulation tester", serial: "SN123", value: 1200, locationId: v.id, staffId: "sam-example" }, "office");
    core.saveTool({ id: tool.id, name: tool.name, locationId: v2.id, staffId: "alex-sample", note: "swap" }, "office");
    expect(core.toolHistory(tool.id)[0]).toMatchObject({ fromLoc: v.id, toLoc: v2.id, toStaff: "alex-sample" });
    expect(core.dueChecks(v2.id, "2026-12")).toMatchObject({ toolCheck: true, vanCheck: true, tools: 1 });
    const chk = core.submitToolCheck({ locationId: v2.id, lines: [{ toolId: tool.id, present: false }], signedName: "Alex Sample" }, "alex-sample");
    expect(chk.missingTools.map((t) => t.id)).toEqual([tool.id]);
    expect(core.getTool(tool.id).status).toBe("missing");
    core.submitToolCheck({ locationId: v2.id, lines: [{ toolId: tool.id, present: true }], signedName: "Alex Sample" }, "alex-sample");
    expect(core.getTool(tool.id).status).toBe("active");
    expect(core.dueChecks(v2.id, "2026-12").toolCheck).toBe(false);
  });
  it("van check needs three photos and every checklist item; keeps history for side-by-side", () => {
    const v = van();
    const ph = core.putPhoto({ mime: "image/jpeg", base64: "AAAA" }, "sam").id;
    const checklist = Object.fromEntries(["extinguisher", "first-aid", "ppe", "ladder-tags", "test-tag", "restraint", "clean", "lockable"].map((k) => [k, "ok" as const]));
    expect(() => core.submitVanCheck({ locationId: v.id, photos: { left: ph }, checklist, signedName: "Sam" }, "sam")).toThrow(/right photo/);
    nowMs = Date.parse("2026-11-05T02:00:00Z");
    core.submitVanCheck({ locationId: v.id, photos: { left: ph, right: ph, rear: ph }, checklist, signedName: "Sam" }, "sam");
    nowMs = Date.parse("2026-12-04T02:00:00Z");
    const c = core.submitVanCheck({ locationId: v.id, photos: { left: ph, right: ph, rear: ph }, checklist: { ...checklist, extinguisher: "fail" }, signedName: "Sam" }, "sam");
    expect(c.fails).toBe(1);
    expect(core.listVanChecks(v.id).map((x) => x.month)).toEqual(["2026-12", "2026-11"]);
    expect(core.getPhoto(ph)?.base64).toBe("AAAA");
  });
});

describe("reminder", () => {
  it("is off by default, then runs on the configured weekday/hour and skips leave and holidays", async () => {
    van();
    expect((await runStockReminder(new Date(nowMs), { perthHour: 14 })).skipped).toBe("reminder is off");
    core.saveSettings({ reminder: { enabled: true, weekday: 4, hour: 14 } });
    expect((await runStockReminder(new Date(nowMs), { perthHour: 18 })).skipped).toBe("not the reminder hour");
    expect((await runStockReminder(new Date(Date.parse("2026-12-03T06:00:00Z")), { perthHour: 14 })).skipped).toBe("not the reminder day");
    const r = await runStockReminder(new Date(nowMs), { perthHour: 14 });
    expect(r.skipped).toBe("");
    expect(r.sent.map((s) => s.staffId)).toEqual(["sam-example"]);
    expect((await runStockReminder(new Date(nowMs), { perthHour: 14 })).skipped).toBe("already ran");
    // Boxing Day 2026 is a Saturday; the WA substitute holiday is Mon 28 Dec. Christmas Day is a Friday.
    expect((await runStockReminder(new Date(Date.parse("2026-12-25T06:00:00Z")), { perthHour: 14 })).skipped).toMatch(/public holiday/);
  });
  it("skips staff on approved leave", async () => {
    van();
    core.saveSettings({ reminder: { enabled: true, weekday: 4, hour: 14 } });
    const leave = tsCore.requestLeave("sam-example", { type: "annual", startDay: "2026-12-04", endDay: "2026-12-04" } as never) as { id: number };
    tsCore.decideLeave(leave.id, "office", "approved");
    const r = await runStockReminder(new Date(nowMs), { perthHour: 14, dryRun: true });
    expect(r.sent).toHaveLength(0);
    expect(r.skippedStaff[0].why).toMatch(/leave/);
  });
});

describe("access", () => {
  it("techs see their own van without prices; office-only routes refuse techs", async () => {
    core.putCatalogue(CATALOGUE);
    const v = van();
    const iso = core.searchItems({ q: "isolator" }).items[0];
    core.savePars(v.id, [{ itemId: iso.id, min: 1, target: 2 }]);
    const me = await (await staffGET(new Request(`${S}?op=me`, { headers: staff() }))).json();
    expect(me.van.id).toBe(v.id);
    expect(JSON.stringify(me)).not.toMatch(/"price"|"supplier"|Acme/);
    expect((await staffGET(new Request(`${S}?op=me&location=${WORKSHOP_ID}`, { headers: staff() }))).status).toBe(403);
    const noVan = await (await staffGET(new Request(`${S}?op=me`, { headers: other() }))).json();
    expect(noVan.van).toBeNull();
    expect((await adminGET(new Request(`${A}?op=overview`, { headers: staff() }))).status).toBe(403);
    expect((await adminPOST(post(A, staff(), { op: "create-orders", lines: [] }))).status).toBe(403);
    expect((await fileGET(new Request(`${A}/file?kind=pars-csv`, { headers: staff() }))).status).toBe(403);
    const ov = await (await adminGET(new Request(`${A}?op=overview`, { headers: admin() }))).json();
    expect(ov.restock.length).toBeGreaterThan(0);
    // tech count via API hides $ but office sees it
    const res = await staffPOST(post(S, staff(), { op: "count", counts: [{ itemId: iso.id, qty: 1 }], signedName: "Sam Example", clientId: "q1" }));
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toMatch(/"value":\d/);
    // another tech can't confirm Sam's restock
    const t = core.createTransfer({ fromId: WORKSHOP_ID, toId: v.id, lines: [{ itemId: iso.id, qty: 1 }] }, "office");
    expect((await staffPOST(post(S, other(), { op: "confirm-transfer", id: t.id }))).status).toBe(403);
    expect((await staffPOST(post(S, staff(), { op: "confirm-transfer", id: t.id, clientId: "t1" }))).status).toBe(200);
    const pars = await fileGET(new Request(`${A}/file?kind=pars-csv`, { headers: admin() }));
    expect(await pars.text()).toContain("Van 1");
  });
});

describe("no truck prompt for non-drivers", () => {
  it("only staff with a vehicle assigned server-side get one; nobody else is asked to pick", async () => {
    const v = van("sam-example");
    // driver: auto-linked, no choice needed
    const meDriver = await (await meGET(new Request("http://x/api/me", { headers: staff() }))).json();
    expect(meDriver.vehicle).toEqual({ id: v.id, name: "Van 1" });
    const stockDriver = await (await staffGET(new Request(`${S}?op=me`, { headers: staff() }))).json();
    expect(stockDriver.van.id).toBe(v.id);
    expect(stockDriver.vans).toEqual([]);
    // non-driver tech: no vehicle, no error, no picker list
    const meOther = await (await meGET(new Request("http://x/api/me", { headers: other() }))).json();
    expect(meOther.vehicle).toBeNull();
    const r = await staffGET(new Request(`${S}?op=me`, { headers: other() }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ van: null, vans: [], admin: false });
    // non-driver office user: no vehicle, but can view any van or the workshop on request
    const meAdmin = await (await meGET(new Request("http://x/api/me", { headers: admin() }))).json();
    expect(meAdmin.vehicle).toBeNull();
    const a = await (await staffGET(new Request(`${S}?op=me`, { headers: admin() }))).json();
    expect(a.van).toBeNull();
    expect(a.ownVan).toBeNull();
    expect(a.vans.map((l: { id: string }) => l.id)).toEqual(expect.arrayContaining([v.id, WORKSHOP_ID]));
    const ws = await (await staffGET(new Request(`${S}?op=me&location=${WORKSHOP_ID}`, { headers: admin() }))).json();
    expect(ws.van.id).toBe(WORKSHOP_ID);
    // office reassigns the vehicle server-side: the old driver loses it, the new one is linked
    core.saveLocation({ id: v.id, name: "Van 1", staffId: "alex-sample" });
    expect((await (await meGET(new Request("http://x/api/me", { headers: other() }))).json()).vehicle?.id).toBe(v.id);
    expect((await (await meGET(new Request("http://x/api/me", { headers: staff() }))).json()).vehicle).toBeNull();
  });
});

describe("Email supplier draft", () => {
  it("builds a mailto with PO, lines and delivery, never sends", async () => {
    const { mailtoFor } = await import("@/lib/stock/mailto");
    const href = mailtoFor({ po: "INF-PO-1001", delivery: "Workshop", notes: "", lines: [{ id: 1, itemId: "x", sku: "AC-1", description: "MC4 pair", unit: "pair", qty: 20, price: 2, receivedQty: 0 }] }, { email: "orders@example.com", account: "A1" });
    expect(href.startsWith("mailto:orders%40example.com?subject=")).toBe(true);
    const body = decodeURIComponent(href.split("body=")[1]);
    expect(body).toContain("purchase order INF-PO-1001 (account A1)");
    expect(body).toContain("- 20 x AC-1 MC4 pair (pair)");
    expect(body).not.toMatch(/\$/); // no prices in the email body
  });
});

describe("par import unit changes", () => {
  it("converts a pack price to per-each when the counting unit becomes each", () => {
    core.putCatalogue([{ supplier: "Acme Wholesale", sku: "TT-CLIP", description: "Panel clips", unit: "500 bag", price: 215 }]);
    const r = core.importParsCsv('location,sku,description,unit,min,target,bin\nHiace,TT-CLIP,Panel clips,"each (clip; sold in bags of 500)",25,100,\n', { replace: false });
    expect(r.issues[0]).toMatch(/price converted to \$0.43 each/);
    const it = core.searchItems({ q: "panel clips", source: "catalogue" }).items[0];
    expect(it).toMatchObject({ unit: "each (clip; sold in bags of 500)", price: 0.43 });
    // a later price list keeps it per clip
    core.putCatalogue([{ supplier: "Acme Wholesale", sku: "TT-CLIP", description: "Panel clips", unit: "each", price: 230 }]);
    expect(core.getItem(it.id).price).toBe(0.46);
  });
  it("keeps a per-clip price when the old unit names no pack size", () => {
    core.putCatalogue([{ supplier: "Acme Wholesale", sku: "TT-CLIP", description: "Panel clips 500 in one bag", unit: "pack", price: 0.43 }]);
    const r = core.importParsCsv('location,sku,description,unit,min,target,bin\nHiace,TT-CLIP,Panel clips,"each (clip; the supplier sells in bags of 500)",25,100,\n');
    expect(r.issues[0]).not.toMatch(/converted/);
    expect(core.searchItems({ q: "panel clips", source: "catalogue" }).items[0]).toMatchObject({ price: 0.43, unit: "each (clip; the supplier sells in bags of 500)" });
  });
});

describe("used stock → tomorrow's restock", () => {
  it("marking off a tub of glue puts the van on the pick list, flags the workshop, and shows up as a usual item", async () => {
    const glue = core.saveItem({ description: "Conduit cement 250 ml", unit: "each", supplier: "Acme Wholesale", price: 8.69 });
    const v = van();
    core.savePars(v.id, [{ itemId: glue.id, min: 1, target: 2, bin: "L1-A1" }]);
    core.savePars(WORKSHOP_ID, [{ itemId: glue.id, min: 2, target: 6 }]);
    core.submitCount({ locationId: v.id, counts: [{ itemId: glue.id, qty: 2 }], signedName: "Sam" }, "sam-example");
    core.adjust({ locationId: WORKSHOP_ID, itemId: glue.id, qty: 3, kind: "found" }, "office");
    const r = core.adjust({ locationId: v.id, itemId: glue.id, qty: 1, kind: "used", jobNumber: "10520", clientId: "u-glue" }, "sam-example");
    expect(r).toMatchObject({ qty: 1, restock: { need: 1, unit: "each", workshopLow: true } });
    const pick = core.pickList();
    expect(pick.vans[0]).toMatchObject({ locationId: v.id });
    expect(pick.vans[0].lines[0]).toMatchObject({ itemId: glue.id, need: 1, workshopQty: 3, usedRecently: 1 });
    expect(pick.workshopShort[0]).toMatchObject({ itemId: glue.id, workshopQty: 3, picks: 1, orderQty: 4 });
    expect(core.frequentItems(v.id)).toEqual([glue.id]);
    // once a restock is on its way the line drops off the pick list
    core.createTransfer({ fromId: WORKSHOP_ID, toId: v.id, lines: [{ itemId: glue.id, qty: 1 }] }, "office");
    expect(core.pickList().vans).toHaveLength(0);
    // the tech sees it on their van
    const me = await (await staffGET(new Request(`${S}?op=me`, { headers: staff() }))).json();
    expect(me.frequent).toEqual([glue.id]);
  });
  it("morning pick-list push is off by default, then sends on workdays only once", async () => {
    const glue = core.saveItem({ description: "Conduit cement 250 ml", unit: "each" });
    const v = van();
    core.savePars(v.id, [{ itemId: glue.id, min: 1, target: 2 }]);
    core.submitCount({ locationId: v.id, counts: [{ itemId: glue.id, qty: 0 }], signedName: "Sam" }, "sam-example");
    expect((await runMorningPickList(new Date(nowMs))).skipped).toBe("morning pick list is off");
    core.saveSettings({ morningPickList: { enabled: true } });
    expect(core.getSettings().reminder.enabled).toBe(false);
    const r = await runMorningPickList(new Date(nowMs));
    expect(r).toMatchObject({ skipped: "", lines: 1 });
    expect(r.sent.length).toBeGreaterThan(0);
    expect((await runMorningPickList(new Date(nowMs))).skipped).toBe("already ran");
    expect((await runMorningPickList(new Date(Date.parse("2026-12-05T23:00:00Z")))).skipped).toBe("weekend");
  });
});
