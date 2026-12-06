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
  { supplier: "Acme Wholesale", sku: "AC-MC4", description: "MC4 connector pair", price: 4.4 },
  { supplier: "Acme Wholesale", sku: "AC-RCBO32", description: "RCBO 32A 30mA Type A", price: 31.75 },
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

import { buildPickList, jobTypes, scrub, windowDays } from "@/lib/stock/wholesaler";
import { DEFAULT_JOB_KITS } from "@/config/stock/job-kits";
import { isWholesalerQuestion } from "@/lib/assistant";
import { runTool } from "@/lib/site/fault-ai";

const cat = () => Object.fromEntries(core.searchItems({ q: "", limit: 500 }).items.filter((i) => i.sku).map((i) => [i.sku, i]));
function van(qty: Record<string, number> = {}) {
  const v = core.saveLocation({ name: "Van 1", staffId: "sam-example", applyKit: false });
  const c = cat();
  core.savePars(v.id, Object.keys(qty).map((sku) => ({ itemId: c[sku].id, min: 1, target: qty[sku] })));
  core.submitCount({ locationId: v.id, counts: Object.entries(qty).map(([sku, q]) => ({ itemId: c[sku].id, qty: q })), signedName: "Sam" }, "sam-example");
  return { v, c };
}

describe("heading to the wholesaler", () => {
  it("helpers: job types from text, working-day window, scrubbing contact details", () => {
    expect(jobTypes("Install Tesla Wall Connector EV charger, 18 m run", DEFAULT_JOB_KITS)).toEqual(["ev_charger"]);
    expect(jobTypes("6.6 kW solar PV with battery", DEFAULT_JOB_KITS).sort()).toEqual(["battery", "solar"]);
    expect(jobTypes("Replace downlights", DEFAULT_JOB_KITS)).toEqual([]);
    expect(windowDays("2026-12-04", 3)).toEqual(["2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"]); // Fri → skips the weekend
    expect(scrub("call 0412 345 678 or a@b.com.au, NMI: 8001234567, 15 x 440W, 10.24 kWh")).toBe("call [phone] or [email], NMI [ref], 15 x 440W, 10.24 kWh");
    expect(isWholesalerQuestion("heading to the wholesaler, what do I need?")).toBe(true);
    expect(isWholesalerQuestion("what should I grab for tomorrow")).toBe(true);
    expect(isWholesalerQuestion("inverter shows error 1173")).toBe(false);
  });

  it("groups by job, subtracts van stock job by job, adds reminders, and never carries prices", async () => {
    const { v, c } = van({ "AC-MC4": 8, "AC-GL20": 5 });
    core.raiseReminder({ locationId: v.id, itemId: c["AC-SIL"].id, kind: "out" }, "sam-example");
    const p = await buildPickList("sam-example", { ai: false });
    expect(p.van?.id).toBe(v.id);
    // scheduled-to-me only: the multi-day job that started yesterday still counts today
    expect(p.jobs.map((j) => j.jobNumber)).toEqual(["10502", "10482", "10490", "10530"]);
    p.jobs.shift();
    expect(p.jobs[2].types).toEqual(["ev_charger"]);
    const mc4 = p.jobs.map((j) => j.lines.find((l) => l.key === "pv-mc4"));
    // 8 pairs on the van: job 1 needs 6 (grab 0), job 2 needs 6 but only 2 left (grab 4)
    expect(mc4[0]).toMatchObject({ need: 6, inVan: 8, grab: 0, itemId: c["AC-MC4"].id });
    expect(mc4[1]).toMatchObject({ need: 6, grab: 4 });
    expect(p.jobs[0].equipment.join(" ")).toMatch(/Fronius/); // main equipment isn't on the grab list
    expect(p.jobs[0].lines.some((l) => /Fronius/.test(l.label))).toBe(false);
    expect(p.jobs[2].lines.find((l) => l.key === "ev-rcbo")).toMatchObject({ itemId: c["AC-RCBO32"].id, grab: 1 });
    expect(p.jobs[2].lines.find((l) => l.key === "ev-cable")?.check).toMatch(/Measure the run/);
    expect(p.reminders).toMatchObject([{ itemId: c["AC-SIL"].id, source: "reminder", grab: 1 }]);
    expect(p.ai).toBe("off");
    expect(JSON.stringify(p)).not.toMatch(/price|9\.5|31\.75|4\.4\b/);
    // look-ahead setting: today only
    core.saveWholesalerSettings({ daysAhead: 0, useAi: false });
    expect((await buildPickList("sam-example")).jobs.map((j) => j.jobNumber)).toEqual(["10502", "10482"]);
  });

  it("AI review adjusts and adds lines; the prompt has no prices or contact details; failure falls back to kits", async () => {
    van({ "AC-MC4": 2 });
    process.env.OPENAI_API_KEY = "sk-test";
    let sent = "";
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      sent = String(init.body);
      const out = { jobs: [{ jobNumber: "10530", adjust: [{ key: "ev-cable", qty: 22, why: "18 m run plus tails." }], add: [{ label: "Bollard / pedestal", search: "pedestal", qty: 1, why: "Charger on a pedestal?", check: "Confirm mounting with the customer." }], caveats: ["Check the main switch rating for the extra load."], summary: "7 kW single phase charger." }] };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
    }) as unknown as typeof fetch;
    try {
      const p = await buildPickList("sam-example", { fetchImpl });
      expect(p.ai).toBe("used");
      const ev = p.jobs.find((j) => j.jobNumber === "10530")!;
      expect(ev.lines.find((l) => l.key === "ev-cable")).toMatchObject({ need: 22, why: "18 m run plus tails." });
      expect(ev.lines.find((l) => l.source === "ai")).toMatchObject({ label: "Bollard / pedestal", itemId: null, grab: 1 });
      expect(ev.caveats.join(" ")).toMatch(/main switch/);
      expect(ev.summary).toMatch(/7 kW/);
      expect(sent).not.toMatch(/"price"|9\.5|31\.75|@|04\d{2}\s?\d{3}|8001999888/);
      expect(sent).toMatch(/NMI \[ref\]/);
      const bad = await buildPickList("sam-example", { fetchImpl: (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch });
      expect(bad.ai).toBe("failed");
      expect(bad.jobs.find((j) => j.jobNumber === "10530")!.lines.find((l) => l.key === "ev-cable")!.need).toBe(25);
    } finally {
      delete process.env.OPENAI_API_KEY;
    }
  });

  it("API: tech gets their list, ticks 'grabbed' onto the van (offline dup safe, closes reminders); no van → refused", async () => {
    const { v, c } = van({ "AC-MC4": 1 });
    core.raiseReminder({ locationId: v.id, itemId: c["AC-MC4"].id, kind: "low" }, "sam-example");
    const r = await staffGET(new Request(`${S}?op=wholesaler`, { headers: tech() }));
    expect(r.status).toBe(200);
    expect((await r.json()).jobs.length).toBe(4);
    const body = { op: "grabbed", locationId: v.id, lines: [{ itemId: c["AC-MC4"].id, qty: 11 }], clientId: "g1" };
    expect(await (await staffPOST(post(S, tech(), body))).json()).toMatchObject({ ok: true, added: 1 });
    expect((await (await staffPOST(post(S, tech(), body))).json()).duplicate).toBe(true);
    expect((core as unknown as { level: (l: string, i: string) => { qty: number } | null }).level(v.id, c["AC-MC4"].id)?.qty).toBe(12);
    expect(core.listReminders({ locationId: v.id, status: "active" })).toEqual([]);
    const no = await staffPOST(post(S, other(), { ...body, clientId: "g2" }));
    expect(no.status).toBeGreaterThanOrEqual(400);
  });

  it("I'm stuck AI tool summarises the list job by job", async () => {
    van({ "AC-MC4": 2 });
    const out = await runTool("wholesaler_list", {}, { jobUuid: "job-10482", staffId: "sam-example" });
    expect(out).toMatch(/Job 10482 \(.*battery\/solar\)/);
    expect(out).toMatch(/Full list: \/stock\/wholesaler/);
    expect(await runTool("wholesaler_list", {}, { jobUuid: "job-10482" })).toBe("Not available.");
  });

  it("office edits job kits and the look-ahead; bad patterns are refused; reset restores the defaults", async () => {
    const g = await (await adminGET(new Request(`${A}?op=job-kits`, { headers: admin() }))).json();
    expect(g.kits.map((k: { type: string }) => k.type)).toEqual(DEFAULT_JOB_KITS.map((k) => k.type));
    expect(g.settings).toEqual({ daysAhead: 3, useAi: true });
    const kits = [{ ...g.kits[0], lines: g.kits[0].lines.slice(0, 1) }];
    const ok = await (await adminPOST(post(A, admin(), { op: "job-kits", kits, settings: { daysAhead: 5, useAi: false } }))).json();
    expect(ok.kits).toHaveLength(1);
    expect(ok.settings).toEqual({ daysAhead: 5, useAi: false });
    const bad = await adminPOST(post(A, admin(), { op: "job-kits", kits: [{ ...kits[0], match: "(" }] }));
    expect(bad.status).toBe(422);
    expect((await adminPOST(post(A, tech(), { op: "job-kits", reset: true }))).status).toBe(403);
    expect((await (await adminPOST(post(A, admin(), { op: "job-kits", reset: true }))).json()).kits).toHaveLength(DEFAULT_JOB_KITS.length);
  });
});
