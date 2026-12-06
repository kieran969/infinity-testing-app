import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cookieName, sessionCookie } from "@/lib/auth";
import { accountById } from "@/lib/accounts";
import { StockCore, WORKSHOP_ID } from "@/lib/stock/core";
import { useLocalStock } from "@/lib/stock/store";
import { restockMessage, runRestockReminders } from "@/lib/stock/flow";
import { TimesheetCore, type SqlLike } from "@/lib/timesheets/core";
import { useLocalStore } from "@/lib/timesheets/store";
import { GET as staffGET, POST as staffPOST } from "@/app/api/stock/route";
import { GET as adminGET, POST as adminPOST } from "@/app/api/admin/stock/route";
import { GET as siteGET } from "@/app/api/site/route";
import { SiteCore } from "@/lib/site/core";
import { useLocalSite } from "@/lib/site/store";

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

let core: StockCore;
let tsCore: TimesheetCore;
let nowMs = 0;
const at = (iso: string) => new Date(Date.parse(iso));
const cookie = (id: string) => ({ cookie: `${cookieName()}=${sessionCookie(accountById(id)!)}` });
const tech = () => cookie("sam-example");
const other = () => cookie("alex-sample");
const admin = () => cookie("kim-admin");
const post = (url: string, h: Record<string, string>, body: unknown) => new Request(url, { method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const S = "http://x/api/stock";
const A = "http://x/api/admin/stock";

// Fake catalogue only.
const CAT = [
  { supplier: "Acme Wholesale", sku: "AC-SIL", description: "Silicone neutral cure 300g", price: 9.5 },
  { supplier: "Acme Wholesale", sku: "AC-GL20", description: "Gland 20mm", price: 1.2 },
];

beforeEach(() => {
  nowMs = Date.parse("2026-12-07T01:30:00Z"); // Mon 9:30 am Perth
  core = new StockCore(sqlite(), () => new Date(nowMs));
  tsCore = new TimesheetCore(sqlite(), () => new Date(nowMs));
  useLocalStock(core);
  useLocalStore(tsCore);
  useLocalSite(new SiteCore(sqlite(), () => new Date(nowMs)));
  core.putCatalogue(CAT);
});
afterEach(() => {
  useLocalStock(null);
  useLocalStore(null);
  useLocalSite(null);
});

function setup() {
  const v = core.saveLocation({ name: "Van 1", staffId: "sam-example", applyKit: false });
  const [sil, gland] = core.searchItems({ q: "" }).items.sort((a, b) => a.sku.localeCompare(b.sku)).reverse();
  core.savePars(v.id, [{ itemId: sil.id, min: 2, target: 4 }, { itemId: gland.id, min: 5, target: 20 }]);
  core.submitCount({ locationId: v.id, counts: [{ itemId: sil.id, qty: 3 }, { itemId: gland.id, qty: 20 }], signedName: "Sam" }, "sam-example");
  tsCore.saveSub("sam-example", { endpoint: "https://push.example/sam", p256dh: "k", auth: "a" });
  tsCore.saveSub("kim-admin", { endpoint: "https://push.example/kim", p256dh: "k", auth: "a" });
  return { v, sil, gland };
}

describe("restock reminders", () => {
  it("tap 'last one used' → one open reminder, pushed to the driver and the office, bundled, repeating every 2 hours in hours", async () => {
    const { v, sil, gland } = setup();
    const r = await (await staffPOST(post(S, tech(), { op: "remind", locationId: v.id, itemId: sil.id, kind: "out", clientId: "c1" }))).json();
    expect(r).toMatchObject({ status: "open", kind: "out", locationId: v.id, need: 1 });
    expect(JSON.stringify(r)).not.toMatch(/"price"|9\.5/);
    // same item again: still one reminder
    const again = await (await staffPOST(post(S, tech(), { op: "remind", locationId: v.id, itemId: sil.id, kind: "low" }))).json();
    expect(again.id).toBe(r.id);
    expect(again.existed).toBe(true);
    // the API call already pushed (new for both people); a second run straight away sends nothing
    expect((await runRestockReminders(new Date(nowMs))).pushes).toEqual([]);
    // a second item: one bundled push each, not two
    await staffPOST(post(S, tech(), { op: "remind", locationId: v.id, itemId: gland.id, kind: "low" }));
    nowMs += 30 * 60_000;
    expect((await runRestockReminders(new Date(nowMs))).pushes).toEqual([]);
    // 2 hours later: everyone with open items is reminded again, one notification each
    nowMs = Date.parse("2026-12-07T04:00:00Z"); // 12:00 Perth
    const rep = await runRestockReminders(new Date(nowMs));
    expect(rep.pushes.map((p) => [p.staffId, p.items]).sort()).toEqual([["kim-admin", 2], ["office", 2], ["sam-example", 2]]);
    expect(rep.pushes.every((p) => !p.isNew)).toBe(true);
    const msg = restockMessage(core.listReminders(), false);
    expect(msg).toMatchObject({ url: "/stock/reminders", tag: "restock-reminders" });
    expect(msg.body).toMatch(/^Still open: /);
    // outside hours and at the weekend: nothing
    expect((await runRestockReminders(at("2026-12-07T10:00:00Z"))).skipped).toBe("outside reminder hours"); // 6 pm
    expect((await runRestockReminders(at("2026-12-05T03:00:00Z"))).skipped).toBe("not a reminder day"); // Sat
    expect((await runRestockReminders(at("2026-12-25T03:00:00Z"))).skipped).toMatch(/public holiday/);
  });

  it("auto: a level hits 0 or drops below min; a restock in closes it; workshop reminders go to the office only", async () => {
    const { v, sil, gland } = setup();
    await staffPOST(post(S, tech(), { op: "adjust", locationId: v.id, itemId: sil.id, qty: 2, kind: "used" })); // 3 → 1 (< min 2)
    let open = core.listReminders();
    expect(open.map((r) => [r.itemId, r.kind, r.source])).toEqual([[sil.id, "low", "auto"]]);
    await staffPOST(post(S, tech(), { op: "adjust", locationId: v.id, itemId: sil.id, qty: 1, kind: "used" })); // → 0
    open = core.listReminders();
    expect(open).toHaveLength(1);
    expect(open[0].kind).toBe("out");
    // the Friday count: glands counted at 0 → reminder
    await staffPOST(post(S, tech(), { op: "count", locationId: v.id, counts: [{ itemId: gland.id, qty: 0 }], signedName: "Sam" }));
    expect(core.listReminders().map((r) => r.itemId).sort()).toEqual([gland.id, sil.id].sort());
    // workshop → van restock confirmed: silicone back to 4 closes it automatically
    core.savePars(WORKSHOP_ID, [{ itemId: sil.id, min: 1, target: 10 }]);
    core.submitCount({ locationId: WORKSHOP_ID, counts: [{ itemId: sil.id, qty: 10 }], signedName: "Office" }, "office");
    const t = core.createTransfer({ fromId: WORKSHOP_ID, toId: v.id, lines: [{ itemId: sil.id, qty: 4 }] }, "office");
    await staffPOST(post(S, tech(), { op: "confirm-transfer", id: t.id }));
    expect(core.listReminders().map((r) => r.itemId)).toEqual([gland.id]);
    expect(core.listReminders({ status: "closed" })[0]).toMatchObject({ itemId: sil.id, status: "restocked", resolvedBy: "auto:transfer-in" });
    // workshop reminder: office only, never the driver
    await staffPOST(post(S, other(), { op: "remind", locationId: WORKSHOP_ID, itemId: sil.id, kind: "out" }));
    nowMs = Date.parse("2026-12-07T06:00:00Z");
    const due = core.dueRestockPushes(["kim-admin"], new Date(nowMs));
    const sam = due.pushes.find((p) => p.staffId === "sam-example")!;
    expect(sam.reminders.every((r) => r.locationKind === "van")).toBe(true);
    expect(due.pushes.find((p) => p.staffId === "kim-admin")!.reminders.some((r) => r.locationId === WORKSHOP_ID)).toBe(true);
  });

  it("resolve: restocked with a qty sets the count; ordered pauses until a date; closes for everyone; permissions", async () => {
    const { v, sil, gland } = setup();
    const a = core.raiseReminder({ locationId: v.id, itemId: sil.id, kind: "out" }, "sam-example");
    const b = core.raiseReminder({ locationId: v.id, itemId: gland.id, kind: "low" }, "sam-example");
    // another tech can't close Sam's van reminder
    expect((await staffPOST(post(S, other(), { op: "resolve-reminder", id: a.id, action: "restocked" }))).status).toBe(403);
    const done = await (await staffPOST(post(S, tech(), { op: "resolve-reminder", id: a.id, action: "restocked", qty: 6, clientId: "r1" }))).json();
    expect(done).toMatchObject({ status: "restocked", resolvedQty: 6 });
    expect(core.levels(v.id).find((l) => l.itemId === sil.id)?.qty).toBe(6);
    // replayed offline action: same answer, no double move
    const dup = await (await staffPOST(post(S, tech(), { op: "resolve-reminder", id: a.id, action: "restocked", qty: 6, clientId: "r1" }))).json();
    expect(dup.duplicate).toBe(true);
    // office marks the other one ordered → paused (not open) until the date, then back
    const ord = await (await staffPOST(post(S, admin(), { op: "resolve-reminder", id: b.id, action: "ordered", until: "2026-12-09" }))).json();
    expect(ord).toMatchObject({ status: "ordered", pausedUntil: "2026-12-09" });
    expect(core.reminderCount([v.id])).toBe(0);
    const mine = await (await staffGET(new Request(`${S}?op=reminders`, { headers: tech() }))).json();
    expect(mine.reminders.map((r: { status: string }) => r.status)).toEqual(["ordered"]);
    nowMs = Date.parse("2026-12-09T01:00:00Z");
    expect(core.reminderCount([v.id])).toBe(1);
    expect(core.getReminder(b.id).status).toBe("open");
    // the other tech (no van) sees none of Sam's
    const none = await (await staffGET(new Request(`${S}?op=reminders`, { headers: other() }))).json();
    expect(none.reminders).toEqual([]);
    // home badge
    const home = await (await siteGET(new Request("http://x/api/site?op=home", { headers: tech() }))).json();
    expect(home.restockOpen).toBe(1);
  });

  it("feeds the restock list and the next supplier order; receiving the order closes workshop reminders", async () => {
    const { sil } = setup();
    const w = core.raiseReminder({ locationId: WORKSHOP_ID, itemId: sil.id, kind: "out" }, "office");
    const list = await (await adminGET(new Request(`${A}?op=overview`, { headers: admin() }))).json();
    const line = list.restock.find((l: { itemId: string; locationId: string }) => l.itemId === sil.id && l.locationId === WORKSHOP_ID);
    expect(line.reminder).toMatchObject({ id: w.id, kind: "out", status: "open" });
    const [order] = await (await adminPOST(post(A, admin(), { op: "create-orders", lines: [{ itemId: sil.id, qty: 6 }] }))).json();
    expect(core.getReminder(w.id)).toMatchObject({ status: "ordered", orderPo: order.po });
    const o = core.getOrder(order.id);
    core.receiveOrder(o.id, [{ lineId: o.lines[0].id, qty: 6 }], "office");
    expect(core.getReminder(w.id)).toMatchObject({ status: "restocked", resolvedBy: "auto:receive" });
  });

  it("office settings validate and change who is told and when", async () => {
    const { v, sil } = setup();
    expect((await adminPOST(post(A, admin(), { op: "restock-settings", settings: { intervalHours: 7 } }))).status).toBe(422);
    expect((await adminPOST(post(A, tech(), { op: "restock-settings", settings: { intervalHours: 1 } }))).status).toBe(403);
    const ok = await (await adminPOST(post(A, admin(), { op: "restock-settings", settings: { intervalHours: 1, startHour: 8, endHour: 15, notifyDriver: false, office: ["kim-admin"] } }))).json();
    expect(ok).toMatchObject({ intervalHours: 1, startHour: 8, endHour: 15, notifyDriver: false, office: ["kim-admin"] });
    core.raiseReminder({ locationId: v.id, itemId: sil.id, kind: "out" }, "sam-example");
    const due = core.dueRestockPushes(["kim-admin", "office"], new Date(nowMs));
    expect(due.pushes.map((p) => p.staffId)).toEqual(["kim-admin"]);
    expect(core.dueRestockPushes(["kim-admin"], at("2026-12-07T08:30:00Z")).why).toBe("outside reminder hours"); // 4:30 pm, after the 3 pm finish
    const cfg = await (await adminGET(new Request(`${A}?op=restock-settings`, { headers: admin() }))).json();
    expect(cfg.office.map((o: { id: string }) => o.id)).toContain("office");
  });
});
