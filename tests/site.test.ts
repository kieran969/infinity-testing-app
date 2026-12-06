import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountById } from "@/lib/accounts";
import { cookieName, sessionCookie } from "@/lib/auth";
import { renderVariation, variationTotals } from "@/lib/pdf/variation";
import { accessLines, findExportLimit } from "@/lib/site/brief";
import { SiteCore } from "@/lib/site/core";
import { askFaultAi, parseSuggest, readScreen, resetGuidesCache, runTool } from "@/lib/site/fault-ai";
import { dialNumbers, faultsForModel, hoursInPerth, isExportStep, modelsIn, parseGuides, slimContentFile, searchGuides, supportHours, telHref, withSettings } from "@/lib/site/guides";
import { useLocalSite } from "@/lib/site/store";
import { DEFAULT_EXPORT_TEXT, type StuckThread } from "@/lib/site/types";
import { writeBack, writebackMode } from "@/lib/site/writeback";
import { StockCore } from "@/lib/stock/core";
import { useLocalStock } from "@/lib/stock/store";
import type { SqlLike } from "@/lib/timesheets/core";
import { GET as siteGET, POST as sitePOST } from "@/app/api/site/route";
import { GET as adminGET, POST as adminPOST } from "@/app/api/admin/site/route";
import { GET as approveGET, POST as approvePOST } from "@/app/api/approve/[token]/route";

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

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const tech = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` });
const other = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("alex-sample")!)}` });
const admin = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` });
const post = (url: string, h: Record<string, string>, body: unknown) => new Request(url, { method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const S = "http://x/api/site";
const A = "http://x/api/admin/site";
const me = { id: "sam-example", name: "Sam Example" };

let core: SiteCore;
let stock: StockCore;
let nowMs = Date.parse("2026-12-06T02:00:00Z");
beforeEach(() => {
  nowMs = Date.parse("2026-12-06T02:00:00Z");
  core = new SiteCore(sqlite(), () => new Date(nowMs));
  stock = new StockCore(sqlite(), () => new Date(nowMs));
  useLocalSite(core);
  useLocalStock(stock);
  resetGuidesCache();
});
afterEach(() => {
  useLocalSite(null);
  useLocalStock(null);
  vi.unstubAllGlobals();
  delete process.env.SERVICEM8_API_KEY;
  delete process.env.OPENAI_API_KEY;
});

describe("site core", () => {
  it("seeds variation names with no prices and write-back OFF", () => {
    const items = core.listVarItems();
    expect(items.length).toBeGreaterThanOrEqual(8);
    expect(items.every((i) => i.price == null)).toBe(true);
    expect(items.map((i) => i.name)).toContain("Switchboard upgrade");
    const s = core.getSettings();
    expect(s).toMatchObject({ liveWriteback: false, liveJobs: [], noShowWaitMin: 15, exportLimitText: DEFAULT_EXPORT_TEXT });
    // re-construct over the same table doesn't re-seed edited prices
    core.saveVarItem({ ...items[0], price: 1234 });
    expect(core.listVarItems()[0].price).toBe(1234);
  });
  it("validates field settings", () => {
    expect(core.saveSettings({ noShowWaitMin: 20, exportLimitText: "Static 1.5 kW." })).toMatchObject({ noShowWaitMin: 20, exportLimitText: "Static 1.5 kW." });
    expect(() => core.saveSettings({ noShowWaitMin: 500 })).toThrow();
    expect(core.saveSettings({ exportLimitText: "  " }).exportLimitText).toBe(DEFAULT_EXPORT_TEXT);
    expect(core.saveSettings({ liveJobs: "#10482, 10490" as never }).liveJobs).toEqual(["10482", "10490"]);
  });
  it("creates variations idempotently, signs on phone, links expire", () => {
    const item = core.listVarItems()[0];
    expect(() => core.createVariation({ kind: "variation", jobUuid: "j", jobNumber: "1", lines: [] }, me)).toThrow();
    const v = core.createVariation({ kind: "variation", jobUuid: "j", jobNumber: "#1", lines: [{ itemId: item.id, qty: 2 }], reason: "Old board", clientId: "c1" }, me);
    const again = core.createVariation({ kind: "variation", jobUuid: "j", jobNumber: "1", lines: [{ itemId: item.id, qty: 2 }], reason: "Old board", clientId: "c1" }, me);
    expect(again.id).toBe(v.id);
    expect(core.listVariations({ jobUuid: "j" })).toHaveLength(1);
    expect(v).toMatchObject({ status: "awaiting", jobNumber: "1" });
    const link = core.shareLink(v.id);
    expect(core.byToken(link.token)?.id).toBe(v.id);
    expect(() => core.sign(v.id, { signerName: "Cust", signaturePhotoId: "p", via: "link", token: "wrong-token-xxxxxxxx" })).toThrow();
    nowMs += 15 * 86400_000;
    expect(core.byToken(link.token)).toBeNull();
    const signed = core.sign(v.id, { signerName: "Pat Customer", signaturePhotoId: "p1", via: "phone" });
    expect(signed).toMatchObject({ status: "signed", signedVia: "phone", signerName: "Pat Customer" });
    expect(() => core.shareLink(v.id)).toThrow(/Already signed/);
  });
  it("layout change needs markup and a reason", () => {
    expect(() => core.createVariation({ kind: "layout", jobUuid: "j", jobNumber: "1", layout: { markupPhotoId: "", background: "", reasons: [], productionImpact: "" } }, me)).toThrow();
    const v = core.createVariation({ kind: "layout", jobUuid: "j", jobNumber: "1", layout: { markupPhotoId: "m1", background: "roof", reasons: ["Shading", "bogus"], productionImpact: "-3%" } }, me);
    expect(v.layout?.reasons).toEqual(["Shading"]);
  });
  it("stuck threads: messages dedupe by clientId; outcomes", () => {
    const t = core.createThread({ jobUuid: "j", jobNumber: "1", text: "F23 on inverter", clientId: "s1" }, me);
    expect(core.createThread({ jobUuid: "j", jobNumber: "1", text: "F23 on inverter", clientId: "s1" }, me).id).toBe(t.id);
    expect(t.status).toBe("ai");
    core.addMessage(t.id, { text: "isolated", clientId: "m1" }, me, "tech");
    const t2 = core.addMessage(t.id, { text: "isolated", clientId: "m1" }, me, "tech");
    expect(t2.messages).toHaveLength(2);
    const fixed = core.setOutcome(t.id, "fixed", "Re-terminated MC4");
    expect(fixed).toMatchObject({ status: "closed", outcome: "fixed", fix: "Re-terminated MC4", faqSuggested: true });
  });
});

describe("write-back modes", () => {
  it("mock without a ServiceM8 credential; dry run by default with one; live only for listed jobs", async () => {
    expect(await writebackMode("10482")).toBe("mock");
    process.env.SERVICEM8_API_KEY = "test-key";
    expect(await writebackMode("10482")).toBe("dry-run");
    core.saveSettings({ liveWriteback: true });
    expect(await writebackMode("10482")).toBe("dry-run"); // no test job picked yet
    core.saveSettings({ liveJobs: ["10482"] });
    expect(await writebackMode("10482")).toBe("live");
    expect(await writebackMode("10490")).toBe("dry-run");
  });
  it("dry run sends nothing and records the plan", async () => {
    process.env.SERVICEM8_API_KEY = "test-key";
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await writeBack({ jobUuid: "j", jobNumber: "10482", note: "hello", attachments: [{ name: "a.pdf", contentType: "application/pdf", bytes: new Uint8Array(10) }], lineItems: [{ name: "x", qty: 1, price: 10 }] });
    expect(r).toMatchObject({ mode: "dry-run", ok: true, plan: { jobNumber: "10482", note: "hello", attachments: [{ name: "a.pdf", bytes: 10 }] } });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("brief + guides parsing", () => {
  it("finds export limits and access notes", () => {
    expect(findExportLimit([{ text: "Export limited to 1.5kW per Western Power", source: "note" }])?.kw).toBe(1.5);
    expect(findExportLimit([{ text: "zero export site", source: "description" }])?.kw).toBe(0);
    expect(accessLines(["Dog in yard. Gate code 1234. Side access only."]).length).toBeGreaterThan(0);
  });
  const PACK = [
    { name: "support-contacts.json", body: JSON.stringify({ contacts: [
      { brand: "Acme Inverters", phone_tech: "1800 ACME AU (= 1800 000 222) / +61 2 5550 1234", hours: "Mon–Fri 9am–5pm AEST", hours_perth: "7am–3pm AWST", email_or_portal: "help@acme.example; Acme Portal", status: "verified", show_in_app: true, source_url: "https://acme.example/contact" },
      { brand: "Beta", phone_tech: "check", hours: "check", status: "check", show_in_app: false },
    ] }) },
    { name: "fault-codes.json", body: JSON.stringify({ meta: { disclaimer: "Field guidance only." }, brands: [{ brand: "Acme", sources: [{ title: "Manual", url: "https://acme.example/m.pdf" }], warranty_process: "Ticket first.", codes: [
      { code: "F23", name: "Isolation fault", meaning: "Low insulation resistance", likely_cause: "Water in a DC connector", onsite_fix: ["Isolate", "Megger each string"], warranty_claim: "Usually NOT a warranty claim", fix_source: "manual", source_ref: "p.12" },
      { code: "E99", name: "Relay fault", meaning: "Internal relay", onsite_fix: ["Restart"], warranty_claim: "Likely warranty", fix_source: "practice" },
    ] }] }) },
    { name: "fault-codes.md", body: "# Fault codes\nsame content" },
    { name: "stop-work.json", body: JSON.stringify({ meta: { actions: { stop: "Stop work", im_stuck: "Press I'm stuck" } }, trees: [{ id: "no_access", title: "No access", intro: "x", root: { type: "question", id: "n1", question: "Waited 15 minutes past the booking window start?", yes: { type: "leaf", actions: ["im_stuck"], instructions: "Escalate." }, no: { type: "leaf", actions: ["stop"], instructions: "Knock, call from the app, and wait 15 minutes before escalating. (The 15-minute wait is a suggestion; set it to Infinity's policy.)" } } }] }) },
    { name: "commissioning/acme.json", body: JSON.stringify({ meta: { disclaimer: "d" }, brand: "Acme", slug: "acme", models: "X1", app: "AcmeApp", brand_sources: [], wa_requirements: { region: "WA", grid_code: "Region B", steps: [{ step: "Set the export limit", detail: "1.5 kW" }] }, brand_steps: [{ step: "Grid code", detail: "Australia-B" }], to_confirm: ["menu names"] }) },
  ];
  it("parses the content pack format", () => {
    const g = parseGuides(PACK);
    expect(g.support).toHaveLength(2);
    expect(g.support.find((c) => c.brand === "Beta")?.show).toBe(false);
    const acme = g.support.find((c) => c.brand === "Acme Inverters")!;
    expect(acme).toMatchObject({ show: true, verified: true, email: "help@acme.example" });
    expect(dialNumbers(acme.phone).map((d) => d.tel)).toEqual(["tel:1800000222", "tel:+61255501234"]);
    expect(supportHours(acme).perth).toBe("7am–3pm AWST");
    expect(g.faults).toHaveLength(2);
    expect(g.faults[0]).toMatchObject({ brand: "Acme", code: "F23", cause: "Water in a DC connector", warranty: false, ref: "p.12", source: "https://acme.example/m.pdf" });
    expect(g.faults[1].warranty).toBe(true);
    expect(g.guides.some((x) => x.file === "fault-codes.md")).toBe(false); // .md twin skipped
    expect(g.trees[0].nodes[g.trees[0].start].options.map((o) => o.label)).toEqual(["Yes", "No"]);
    const leaves = Object.values(g.trees[0].nodes).filter((n) => !n.options.length);
    expect(leaves.map((l) => l.outcome).sort()).toEqual(["call", "stop"]);
    expect(g.commissioning[0]).toMatchObject({ brand: "Acme", gridCode: "Region B", toConfirm: ["menu names"] });
    expect(isExportStep(g.commissioning[0].wa[0].step)).toBe(true);
    expect(g.actions.im_stuck).toBe("Press I'm stuck");
    expect(searchGuides(g, "acme f23")[0].title).toContain("F23");
  });
  it("applies the office no-show wait to guide text", () => {
    const g = parseGuides(PACK);
    const leaf = Object.values(g.trees[0].nodes).find((n) => n.outcome === "stop")!;
    expect(withSettings(leaf.text, { noShowWaitMin: 25 })).toBe("Knock, call from the app, and wait 25 minutes before escalating.");
    expect(withSettings("waited 15 minutes past", { noShowWaitMin: 10 })).toBe("waited 10 minutes past");
  });
  it("converts support hours to Perth time and builds tel links", () => {
    const winter = new Date("2026-07-01T00:00:00Z");
    const summer = new Date("2026-12-01T00:00:00Z");
    expect(hoursInPerth("Mon–Fri 9am–5pm AEST", "", winter)).toMatch(/^7am-3pm Perth/);
    expect(hoursInPerth("Mon-Fri 8:30am-5pm", "Australia/Sydney", summer)).toMatch(/^5:30am-2pm Perth/);
    expect(hoursInPerth("Mon-Fri 8am-4pm Brisbane time", "", summer)).toMatch(/^6am-2pm Perth/);
    expect(hoursInPerth("Not stated")).toBeNull();
    expect(telHref("(03) 5550 1234")).toBe("tel:0355501234");
    expect(telHref("+61 0491 570 006")).toBe("tel:+61491570006");
  });
});

describe("fault-finding AI", () => {
  it("parses outcome suggestions", () => {
    expect(parseSuggest("Check the MC4.\n[[suggest: warranty, call]]")).toEqual({ text: "Check the MC4.", suggest: ["warranty", "call"] });
    expect(parseSuggest("[[suggest: bogus]] hi").suggest).toEqual([]);
  });
  it("falls back to saved guides with no key", async () => {
    core.putContent([{ name: "fault-codes.json", body: JSON.stringify({ brands: [{ brand: "Acme", codes: [{ code: "F23", name: "Isolation fault", meaning: "Low insulation", onsite_fix: ["Megger"] }] }] }) }]);
    const t = core.createThread({ jobUuid: "j", jobNumber: "1", text: "Acme F23" }, me);
    const r = await askFaultAi(t, null, new Map());
    expect(r.fallback).toBe(true);
    expect(r.text).toMatch(/F23/);
  });
  it("runs tools, collects web citations and the suggestion", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    core.putContent([{ name: "support-contacts.json", body: JSON.stringify({ contacts: [{ brand: "Acme", phone_tech: "1800 000 111", status: "verified", show_in_app: true }] }) }]);
    const bodies: Record<string, unknown>[] = [];
    const replies = [
      { output: [{ type: "function_call", call_id: "c1", name: "support_contact", arguments: JSON.stringify({ brand: "Acme" }) }] },
      { output: [{ type: "message", content: [{ type: "output_text", text: "Ring Acme support.\n[[suggest: call]]", annotations: [{ type: "url_citation", url: "https://acme.example/f23", title: "F23 bulletin" }] }] }] },
    ];
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(replies.shift()), { status: 200 });
    });
    const t = core.createThread({ jobUuid: "j", jobNumber: "1", text: "Acme E99 won't clear" }, me);
    const r = await askFaultAi(t, null, new Map(), f as unknown as typeof fetch);
    expect(r).toMatchObject({ fallback: false, text: "Ring Acme support.", suggest: ["call"], sources: [{ url: "https://acme.example/f23" }] });
    expect(r.refs[0]).toMatch(/support_contact/);
    expect(JSON.stringify(bodies[0].tools)).toContain("web_search");
    expect(String((bodies[0].input as { content: string }[])[0].content)).toMatch(/wait 15 minutes/);
    const out = (bodies[1].input as { type?: string; output?: string }[]).find((x) => x.type === "function_call_output");
    expect(out?.output).toContain("1800 000 111");
  });
  it("hides unverified support numbers from the AI", async () => {
    core.putContent([{ name: "support-contacts.json", body: JSON.stringify({ contacts: [{ brand: "Beta", phone_tech: "1800 123 456", status: "check", show_in_app: false }] }) }]);
    const out = await runTool("support_contact", { brand: "Beta" }, { jobUuid: "j" });
    expect(out).not.toContain("1800 123 456");
    expect(out).toMatch(/not verified/);
  });
  it("models list: pick a model → manual, its codes and commissioning; the AI can look it up", async () => {
    // Fake content only (the real pack is uploaded to the server, never in git).
    const models = { meta: { generated: "x" }, servicem8_crosscheck: { lines_mentioning: { Acme: 3 } }, models: [
      { brand: "Acme", model: "AX-5K-S2 (hybrid, 1-ph)", category: "inverter", supplier_sku: "AX-5K-S2", qty_bought: 25, suppliers: ["Wholesaler One"], first_bought: "2026-01-01", manuals: [{ title: "Acme AX manual", url: "https://acme.example/ax.pdf" }], fault_codes: "yes", commissioning_page: "commissioning/acme.json", note: "" },
      { brand: "Acme", model: "Wallbox 7", category: "ev_charger", supplier_sku: "AW7", manuals: [{ title: "Wallbox", url: "https://acme.example/w.pdf" }], fault_codes: "partial", commissioning_page: null, note: "LED patterns only" },
      { brand: "Zeta", model: "ZT-10 battery", category: "battery", manuals: [], fault_codes: "no", note: "One unit." },
    ] };
    const faults = { brands: [
      { brand: "Acme", models_covered: "AX series", codes: [{ code: "F23", name: "Isolation", meaning: "Low insulation" }] },
      { brand: "EV chargers (Acme Wallbox)", codes: [{ code: "E1", name: "Earth", meaning: "PE missing" }] },
    ] };
    const files = [{ name: "models.json", body: JSON.stringify(models) }, { name: "fault-codes.json", body: JSON.stringify(faults) }];
    const slim = slimContentFile(files[0]);
    expect(slim.body).not.toMatch(/qty_bought|Wholesaler One|first_bought|servicem8_crosscheck/);
    const g = parseGuides([slim, files[1]]);
    expect(g.models).toHaveLength(3);
    const [ax, wall, zeta] = g.models;
    expect(ax).toMatchObject({ brand: "Acme", coverage: "yes", commissioning: "acme", manuals: [{ url: "https://acme.example/ax.pdf" }] });
    expect(faultsForModel(g, ax).map((i) => g.faults[i].code)).toEqual(["F23"]);
    expect(faultsForModel(g, wall).map((i) => g.faults[i].code)).toEqual(["E1"]);
    expect(faultsForModel(g, zeta)).toEqual([]);
    expect(modelsIn(g, "Customer's Acme AX-5K-S2 shows F23 every morning")[0]).toBe(ax);
    expect(searchGuides(g, "AX-5K-S2 manual").some((h) => h.type === "model")).toBe(true);
    core.putContent(files);
    resetGuidesCache();
    const out = await runTool("model_lookup", { query: "AX-5K-S2" }, { jobUuid: "j" });
    expect(out).toContain("https://acme.example/ax.pdf");
    expect(out).toContain("F23");
    expect(out).toMatch(/Commissioning guide in the app/);
    // the phone gets the slim file from the content API
    const res = await siteGET(new Request("http://x/api/site?op=content", { headers: { cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` } }));
    expect(JSON.stringify(await res.json())).not.toMatch(/qty_bought|Wholesaler One/);
  });
  it("reads an error screen photo", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const f = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ brand: "GoodWe", model: "ESA", code: "F23", screenText: "Isolation Fault", device: "inverter" }) } }] })));
    expect(await readScreen({ mime: "image/jpeg", base64: "AAAA" }, "", f as unknown as typeof fetch)).toMatchObject({ ok: true, brand: "GoodWe", code: "F23" });
    delete process.env.OPENAI_API_KEY;
    expect((await readScreen({ mime: "image/jpeg", base64: "AAAA" })).ok).toBe(false);
  });
});

describe("site API", () => {
  it("variation → sign → mock write-back with PDF; customer link is public and token-guarded", async () => {
    const item = core.listVarItems()[0];
    core.saveVarItem({ ...item, price: 100 });
    const c = await sitePOST(post(S, tech(), { op: "variation-create", jobUuid: "job-10482", jobNumber: "10482", address: "1 Test St", lines: [{ itemId: item.id, qty: 2 }], reason: "Board is old", clientId: "v1" }));
    expect(c.status).toBe(200);
    const v = (await c.json()).variation;
    const l = await sitePOST(post(S, tech(), { op: "variation-link", id: v.id }));
    const link = (await l.json()).url as string;
    const token = link.split("/approve/")[1];
    const g = await approveGET(new Request(`http://x/api/approve/${token}`), { params: { token } });
    const pub = (await g.json()).variation;
    expect(pub).not.toHaveProperty("createdBy");
    expect(pub).not.toHaveProperty("token");
    expect(pub.lines[0].price).toBe(100);
    expect((await approveGET(new Request("http://x"), { params: { token: "nope-nope-nope-nope" } })).status).toBe(404);
    const bad = await approvePOST(post(`http://x/api/approve/${token}`, {}, { signerName: "Pat", signature: { mime: "image/png", base64: PNG } }), { params: { token } });
    expect(bad.status).toBe(422); // must tick agree
    const ok = await approvePOST(post(`http://x/api/approve/${token}`, {}, { signerName: "Pat Customer", agree: true, signature: { mime: "image/png", base64: PNG } }), { params: { token } });
    expect(ok.status).toBe(200);
    const after = core.getVariation(v.id);
    expect(after).toMatchObject({ status: "signed", signedVia: "link" });
    expect(after.writeback?.mode).toBe("mock");
    expect(after.writeback?.plan.attachments.some((a) => a.name.endsWith(".pdf"))).toBe(true);
    expect(after.writeback?.plan.lineItems).toEqual([{ name: `Variation: ${item.name}`, qty: 2, price: 100 }]);
    expect(core.listOutbox()).toHaveLength(1);
  });
  it("renders the variation PDF and totals with GST", async () => {
    const item = core.listVarItems()[1];
    core.saveVarItem({ ...item, price: 50 });
    const v = core.createVariation({ kind: "variation", jobUuid: "j", jobNumber: "1", lines: [{ itemId: item.id, qty: 3 }, { itemId: core.listVarItems()[2].id, qty: 1 }], reason: "r" }, me);
    expect(variationTotals(v)).toMatchObject({ exGst: 150, gst: 15, incGst: 165, unpriced: 1 });
    const pdf = await renderVariation(v, { photos: [], markup: null, signature: null });
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });
  it("stuck threads are private to the tech and the office", async () => {
    const r = await sitePOST(post(S, tech(), { op: "stuck-start", jobUuid: "job-10482", jobNumber: "10482", text: "GoodWe F23", clientId: "st1" }));
    expect(r.status).toBe(200);
    const t = (await r.json()).thread as StuckThread;
    expect(t.messages.at(-1)?.role).toBe("ai"); // fallback reply (no key in tests)
    expect((await siteGET(new Request(`${S}?op=thread&id=${t.id}`, { headers: other() }))).status).toBe(403);
    expect((await siteGET(new Request(`${S}?op=thread&id=${t.id}`, { headers: admin() }))).status).toBe(200);
    expect((await adminGET(new Request(`${A}?op=overview`, { headers: tech() }))).status).toBe(403);
    const esc = await sitePOST(post(S, tech(), { op: "stuck-outcome", id: t.id, outcome: "escalate" }));
    expect((await esc.json()).thread.status).toBe("open");
    const rep = await adminPOST(post(A, admin(), { op: "stuck-reply", id: t.id, text: "Megger the strings" }));
    const t2 = (await rep.json()).thread as StuckThread;
    expect(t2.status).toBe("answered");
    expect(t2.writebacks.at(-1)?.mode).toBe("mock");
    const fixed = await sitePOST(post(S, tech(), { op: "stuck-outcome", id: t.id, outcome: "fixed", fix: "Water in an MC4, replaced it" }));
    expect((await fixed.json()).thread).toMatchObject({ outcome: "fixed", faqSuggested: true });
  });
  it("field settings reach installers with the guides; write-back details don't", async () => {
    await adminPOST(post(A, admin(), { op: "settings", noShowWaitMin: 20, exportLimitText: "Static 1.5 kW only." }));
    const r = await siteGET(new Request(`${S}?op=content`, { headers: tech() }));
    const d = await r.json();
    expect(d.settings).toEqual({ noShowWaitMin: 20, exportLimitText: "Static 1.5 kW only.", officePhone: "" });
    expect(JSON.stringify(d)).not.toContain("liveWriteback");
    expect((await sitePOST(post(S, tech(), { op: "fault-read", photo: { mime: "text/html", base64: "x" } }))).status).toBe(422);
  });
  it("find a part lists vans with drivers", async () => {
    const vanLoc = stock.saveLocation({ name: "Van 1", staffId: "sam-example", applyKit: false });
    const it = stock.saveItem({ description: "MC4 connector pair", unit: "pair" });
    stock.savePars(vanLoc.id, [{ itemId: it.id, min: 2, target: 6 }]);
    stock.submitCount({ locationId: vanLoc.id, counts: [{ itemId: it.id, qty: 4 }], signedName: "Sam Example" }, "sam-example");
    const r = await siteGET(new Request(`${S}?op=find&q=mc4`, { headers: other() }));
    const d = await r.json();
    const row = d.items.find((x: { itemId: string }) => x.itemId === it.id);
    expect(row.places[0]).toMatchObject({ name: "Van 1", qty: 4, driver: "Sam Example" });
  });
});

describe("fault code matching", () => {
  it("covers slashes, ranges, prefixes and leading zeros", async () => {
    const { codeVariants, normCode } = await import("@/lib/site/guides");
    expect(codeVariants("F06/F07").has(normCode("F07"))).toBe(true);
    expect(codeVariants("F12-F15").has(normCode("f14"))).toBe(true);
    expect(codeVariants("IE 025/026").has(normCode("IE26"))).toBe(true);
    expect(codeVariants("IE 013").has(normCode("ie 13"))).toBe(true);
    expect(codeVariants("41-45, 47").has(normCode("43"))).toBe(true);
    expect(codeVariants("F18").has(normCode("F19"))).toBe(false);
  });
});

describe("AI turn lock", () => {
  it("claims one AI reply per tech message", () => {
    const t = core.createThread({ jobUuid: "j", jobNumber: "1", text: "F18" }, me);
    expect(core.claimAiTurn(t.id)).toBe(true);
    expect(core.claimAiTurn(t.id)).toBe(false);
    core.addMessage(t.id, { text: "reply" }, { id: "ai", name: "AI" }, "ai");
    expect(core.claimAiTurn(t.id)).toBe(false);
    core.addMessage(t.id, { text: "next", clientId: "n" }, me, "tech");
    expect(core.claimAiTurn(t.id)).toBe(true);
  });
});

describe("offline search", () => {
  it("joins a short prefix and number into one code", () => {
    const g = parseGuides([{ name: "fault-codes.json", body: JSON.stringify({ brands: [{ brand: "SolaX", codes: [{ code: "IE 013", name: "Isolation Fault", meaning: "Low insulation" }, { code: "IE 001", name: "TZ", meaning: "x" }] }] }) }]);
    expect(searchGuides(g, "SolaX X1 hybrid showing IE 013 after the rain")[0].title).toContain("IE 013");
    expect(dialNumbers("(02) 9000 7676")[0]).toEqual({ display: "(02) 9000 7676", tel: "tel:0290007676" });
  });
});
