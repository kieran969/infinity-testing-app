import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cookieName, sessionCookie } from "@/lib/auth";
import { accountById } from "@/lib/accounts";
import { warrantyCheck, warrantyClaim } from "@/config/forms/warranty-claim";
import { SM8_WARRANTY } from "@/config/warranty/brands";
import { TimesheetCore, type SqlLike } from "@/lib/timesheets/core";
import { useLocalStore } from "@/lib/timesheets/store";
import { eligibilityFor, isoFromAu } from "@/lib/warranty/eligibility";
import { WarrantyCore } from "@/lib/warranty/core";
import { useLocalWarranty } from "@/lib/warranty/store";
import { submitWarrantyClaim } from "@/lib/warranty/flow";
import { businessDaysSince } from "@/lib/warranty/time";
import { plannedChanges, poWithRma } from "@/lib/servicem8/warranty-job";
import { issuesForDraft, blockingIssues } from "@/lib/sheets/validate";
import { renderWarrantyClaim } from "@/lib/pdf/warranty";
import { GET as listGET } from "@/app/api/warranty/claims/route";
import { GET as oneGET } from "@/app/api/warranty/claims/[id]/route";
import { POST as statusPOST } from "@/app/api/warranty/claims/[id]/status/route";
import { GET as fileGET } from "@/app/api/warranty/claims/[id]/files/[file]/route";
import { GET as weeklyGET } from "@/app/api/admin/timesheets/weekly/route";
import { POST as testClaimPOST } from "@/app/api/admin/warranty/test-claim/route";
import { POST as brandsPOST } from "@/app/api/admin/warranty/brands/route";
import { brandFor, setBrandOverrides } from "@/config/warranty/brands";
import type { FieldValue } from "@/lib/sheets/types";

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

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const f = (value: string, extra: Partial<FieldValue> = {}): FieldValue => ({ value, confirmed: true, ...extra });
const TOKEN = "test-bot-token-0123456789abcdef";

/** A complete fake GoodWe claim (no real customer data). */
function goodwe(over: Record<string, FieldValue> = {}): Record<string, FieldValue> {
  return {
    jobNumber: f("10520"),
    clientName: f("Sample: Wattle Way Residence"),
    siteAddress: f("6 Wattle Way, Coogee WA 6166"),
    ownerName: f("Alex Sample"),
    ownerPhone: f("0400 000 000"),
    ownerEmail: f("alex.sample@example.com"),
    installer: f("Infinity"),
    installJob: f("9120"),
    installDate: f("12/03/2022"),
    techName: f("Sam Example"),
    techLicence: f("EW000001"),
    techSaa: f("S0000001"),
    attendanceDate: f("04/12/2026"),
    failureDate: f("01/12/2026"),
    faultyItem: f("Inverter"),
    inverterMake: f("GoodWe"),
    inverterModel: f("GW5000-NS"),
    inverterSerial: f("55000NSU000TEST"),
    inverterKw: f("5"),
    registered: f("No"),
    monitoring: f("SEMS"),
    panelMake: f("Jinko"),
    panelQty: f("16"),
    stringCount: f("2"),
    stringLayout: f("8+8"),
    location: f("Outdoor"),
    covered: f("Shaded / covered"),
    clearance: f(">0.6 m"),
    faultDescription: f("No generation since Monday. Isolation alarm every morning."),
    errorCodes: f("F23 Isolation fault"),
    "photo.error": f("LCD", { photoDataUrl: PNG }),
    troubleshooting: f("Isolator cycle, restart, IR tested both strings."),
    externalCause: f("No"),
    "s1.vocMeasured": f("410"),
    "s1.irPos": f("0.4"),
    "s1.irNeg": f("12"),
    "s2.vocMeasured": f("409"),
    "s2.irPos": f("40"),
    "s2.irNeg": f("40"),
    irVoltage: f("500 V"),
    "photo.plate": f("Plate", { photoDataUrl: PNG }),
    "photo.wholeUnit": f("Unit", { photoDataUrl: PNG }),
    techAction: f("Left isolated (safe)"),
    safeToLeave: f("Yes"),
    customerTold: f("Yes"),
    preferredChannel: f("Both"),
    signedAt: f("2026-12-04T10:00"),
    signature: f(PNG),
    ...over,
  };
}

describe("warranty eligibility (brand table)", () => {
  it("GoodWe 5 years unregistered, in warranty, 1-month claim window, RMA banner", () => {
    const e = eligibilityFor(goodwe(), "2026-12-05");
    expect(e.eligibility).toBe("in_warranty");
    expect(e.termYears).toBe(5);
    expect(e.expiresOn).toBe("2027-03-12");
    expect(e.remaining).toBe("3 mths left");
    expect(e.claimDeadline).toBe("2026-12-31");
    expect(e.hints.join(" ")).toMatch(/register/i);
    expect(e.warnings.join(" ")).toMatch(/do not swap from van stock without an RMA/);
  });
  it("GoodWe registered + SEMS gets 10 years; expired / external / not our install", () => {
    expect(eligibilityFor(goodwe({ registered: f("Yes") }), "2026-12-05").termYears).toBe(10);
    expect(eligibilityFor(goodwe({ installDate: f("01/01/2020") }), "2026-12-05").eligibility).toBe("expired");
    expect(eligibilityFor(goodwe({ externalCause: f("Yes") }), "2026-12-05").eligibility).toBe("external_fault");
    expect(eligibilityFor(goodwe({ installer: f("Another installer") }), "2026-12-05").eligibility).toBe("not_our_install");
    expect(eligibilityFor(goodwe({ installer: f("Another installer"), "photo.proof": f("inv", { photoDataUrl: PNG }) }), "2026-12-05").eligibility).toBe("in_warranty");
    const late = eligibilityFor(goodwe({ failureDate: f("01/10/2026") }), "2026-12-05");
    expect(late.claimWindowPassed).toBe(true);
  });
  it("Fronius 10, SolarEdge 12 / optimiser 25, Enphase IQ8, Sungrow TBD = unknown", () => {
    const fr = eligibilityFor(goodwe({ inverterMake: f("Fronius"), inverterModel: f("Primo 5.0") }), "2026-12-05");
    expect(fr.termYears).toBe(10);
    expect(fr.hints.join(" ")).toMatch(/years 1-5/);
    expect(eligibilityFor(goodwe({ inverterMake: f("SolarEdge") }), "2026-12-05").termYears).toBe(12);
    expect(eligibilityFor(goodwe({ faultyItem: f("Optimiser"), itemMake: f("SolarEdge"), itemModel: f("S440"), itemSerial: f("X") }), "2026-12-05").termYears).toBe(25);
    expect(eligibilityFor(goodwe({ inverterMake: f("Enphase"), inverterModel: f("IQ8AC"), installDate: f("02/11/2024") }), "2026-12-05").termYears).toBe(25);
    expect(eligibilityFor(goodwe({ inverterMake: f("Sungrow") }), "2026-12-05").eligibility).toBe("unknown");
    expect(isoFromAu("31/02/2026")).toBe("");
  });
});

describe("Warranty Claim form validation (red, blocks the save)", () => {
  it("a complete GoodWe claim has no blocking issues", () => {
    const issues = blockingIssues(issuesForDraft({ templateId: "warranty-claim", values: goodwe(), signage: {} }, "mock"));
    expect(issues).toEqual([]);
  });
  it("brand evidence: SolarEdge needs proof, firmware, internal photo, VDC; Sungrow needs every string + AC/N-E photos", () => {
    const se = warrantyCheck(goodwe({ inverterMake: f("SolarEdge"), inverterModel: f("SE5000H") }), "2026-12-05").map((i) => i.id);
    expect(se).toEqual(expect.arrayContaining(["photo.proof", "firmware", "photo.firmware", "photo.internal", "vdcDisconnected"]));
    const sg = warrantyCheck(goodwe({ inverterMake: f("Sungrow"), inverterModel: f("SG5.0RS"), stringCount: f("3") }), "2026-12-05").map((i) => i.id);
    expect(sg).toEqual(expect.arrayContaining(["s3.vocMeasured", "s3.irPos", "acVoltage", "photo.acTerminal", "neContinuity", "photo.ne"]));
    const missing = warrantyCheck(goodwe({ inverterSerial: f(""), "photo.plate": f(""), "photo.error": f(""), failureDate: f("2/2/2021") }), "2026-12-05").map((i) => i.id);
    expect(missing).toEqual(expect.arrayContaining(["inverterSerial", "photo.plate", "photo.error", "failureDate"]));
    const issues = blockingIssues(issuesForDraft({ templateId: "warranty-claim", values: goodwe({ inverterSerial: f("") }), signage: {} }, "mock"));
    expect(issues.find((i) => i.id === "inverterSerial")?.message).toMatch(/serial/);
  });
  it("safe to leave = No and external cause = Yes need a note; banners show the eligibility", () => {
    const ids = blockingIssues(issuesForDraft({ templateId: "warranty-claim", values: goodwe({ safeToLeave: f("No"), externalCause: f("Yes") }), signage: {} }, "mock")).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["safeToLeave", "externalCause"]));
    const banners = warrantyClaim.banners!(goodwe({ externalCause: f("Yes") }), "wc-outcome");
    expect(banners[0].title).toMatch(/Likely not a warranty fault/);
    expect(warrantyClaim.suggest!({ uuid: "x", jobNumber: "1", address: "", companyName: "", description: "Inverter fault", badges: [SM8_WARRANTY.badgeUuid] })).toBe(true);
    expect(warrantyClaim.filename({ jobNumber: "10520", values: goodwe(), when: new Date("2026-12-05T02:00:00Z") })).toBe("Warranty-Claim-10520-GoodWe-55000NSU000TEST-20261205.pdf");
  });
});

describe("ServiceM8 job writes (only the approved ones)", () => {
  it("badge + category, keeps Inverter Swap, RMA into PO without losing a PO", () => {
    expect(plannedChanges({ badges: "", category_uuid: "", purchase_order_number: "" }, { tag: true }).body).toEqual({
      badges: JSON.stringify([SM8_WARRANTY.badgeUuid]),
      category_uuid: SM8_WARRANTY.categoryWarranty,
    });
    expect(plannedChanges({ badges: '["b1"]', category_uuid: SM8_WARRANTY.keepCategories[0] }, { tag: true }).body).toEqual({ badges: JSON.stringify(["b1", SM8_WARRANTY.badgeUuid]) });
    expect(poWithRma("", "R123")).toBe("RMA R123");
    expect(poWithRma("RMA OLD", "R123")).toBe("RMA R123");
    expect(poWithRma("PO-77", "R123")).toBe("PO-77 | RMA R123");
    expect(plannedChanges({ badges: JSON.stringify([SM8_WARRANTY.badgeUuid, "b1"]) }, { removeBadge: true }).body).toEqual({ badges: '["b1"]' });
  });
});

describe("claim submit + Warranty bot endpoints against a mocked ServiceM8", () => {
  type Call = { method: string; url: string; body?: unknown };
  let calls: Call[];
  let ts: TimesheetCore;
  let job: Record<string, unknown>;
  const realFetch = globalThis.fetch;
  const nowMs = Date.parse("2026-12-05T02:00:00Z");
  const auth = { authorization: `Bearer ${TOKEN}` };
  const admin = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` });
  const sm8Calls = () => calls.filter((c) => c.url.startsWith("https://sm8.mock.invalid/"));

  beforeEach(() => {
    calls = [];
    job = { uuid: "job-uuid-1", badges: "[]", category_uuid: "", purchase_order_number: "" };
    process.env.SERVICEM8_API_KEY = "fake-key-for-test";
    process.env.SERVICEM8_API_BASE = "https://sm8.mock.invalid/api_1.0";
    process.env.WARRANTY_BOT_TOKEN = TOKEN;
    process.env.APP_SESSION_SECRET = "test-session-secret";
    process.env.TIMESHEET_EXPORT_TOKEN = "other-token-abcdef";
    process.env.STAFF_ACCOUNTS = JSON.stringify([
      { id: "sam-example", name: "Sam Example", role: "staff", timesheet: true, mobile: "", pin: "111111" },
      { id: "kim-admin", name: "Kim Admin", role: "admin", timesheet: false, mobile: "", pin: "999999" },
    ]);
    ts = new TimesheetCore(sqlite(), () => new Date(nowMs));
    useLocalStore(ts);
    useLocalWarranty(new WarrantyCore(sqlite(), () => new Date(nowMs)));
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      let body: unknown;
      if (typeof init?.body === "string") body = JSON.parse(init.body);
      else if (init?.body instanceof FormData) body = { name: init.body.get("attachment_name"), related: init.body.get("related_object_uuid") };
      calls.push({ method, url, body });
      if (!url.startsWith("https://sm8.mock.invalid/")) return new Response("{}", { status: 200 });
      if (url.endsWith("/attachment.json") && method === "POST") return new Response("{}", { status: 200, headers: { "x-record-uuid": `att-${calls.length}` } });
      if (url.endsWith("/note.json") && method === "POST") return new Response("{}", { status: 200, headers: { "x-record-uuid": `note-${calls.length}` } });
      if (url.endsWith("/job/job-uuid-1.json") && method === "GET") return Response.json(job);
      if (url.endsWith("/job/job-uuid-1.json") && method === "POST") {
        job = { ...job, ...(body as object) };
        return Response.json({ errorCode: 0 });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    useLocalStore(null);
    useLocalWarranty(null);
    for (const k of ["SERVICEM8_API_KEY", "SERVICEM8_API_BASE", "WARRANTY_BOT_TOKEN", "TIMESHEET_EXPORT_TOKEN", "STAFF_ACCOUNTS", "APP_SESSION_SECRET", "WARRANTY_WEBHOOK_URL", "WARRANTY_WEBHOOK_SECRET", "APP_ORIGIN"]) delete process.env[k];
    setBrandOverrides([]);
  });

  const fakeJob = { uuid: "job-uuid-1", jobNumber: "10520", address: "6 Wattle Way, Coogee WA 6166", companyName: "Sample: Wattle Way Residence" };

  it("submit writes PDF + JSON + one note + badge/category only, stores the claim, pushes the office; a re-send changes nothing", async () => {
    const r = await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    expect(r.duplicate).toBe(false);
    const writes = sm8Calls().filter((c) => c.method === "POST");
    expect(writes.map((c) => c.url.replace("https://sm8.mock.invalid/api_1.0/", ""))).toEqual(["attachment.json", "attachment.json", "note.json", "job/job-uuid-1.json"]);
    expect((writes[0].body as { name: string }).name).toBe("Warranty-Claim-10520-GoodWe-55000NSU000TEST-20261205.pdf");
    expect((writes[1].body as { name: string }).name).toBe("Warranty-Claim-10520.json");
    expect(String((writes[2].body as { note: string }).note)).toMatch(/^WARRANTY CLAIM submitted: GoodWe GW5000-NS S\/N 55000NSU000TEST installed 12\/3\/2022 \(in warranty, 3 mths left\)\. Fault: F23 Isolation fault/);
    expect(String((writes[2].body as { note: string }).note)).toMatch(/Next: Warranty bot lodges with GoodWe \(deadline 31\/12\/2026\)/);
    expect(Object.keys(writes[3].body as object).sort()).toEqual(["badges", "category_uuid"]);
    expect(job.badges).toBe(JSON.stringify([SM8_WARRANTY.badgeUuid]));
    expect(ts.notifications().some((n) => n.kind === "warranty-new" && /Job 10520: GoodWe GW5000-NS/.test(n.detail) && n.detail.includes(`/admin/warranty/${r.record.id}`))).toBe(true);
    const again = await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    expect(again.duplicate).toBe(true);
    expect(sm8Calls().filter((c) => c.method === "POST").length).toBe(4);
  });

  it("bot GET with the token lists new claims with links; wrong token 401; staff 403; token not accepted elsewhere", async () => {
    const { record } = await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    const res = await listGET(new Request("https://app.test/api/warranty/claims?status=new", { headers: auth }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { count: number; claims: { id: string; status: string; claim: { schema: string; photos: { url: string }[]; history: unknown[] }; links: { pdf: string; status: string } }[] };
    expect(data.count).toBe(1);
    expect(data.claims[0].id).toBe(record.id);
    expect(data.claims[0].claim.schema).toBe("infinity.warranty.v1");
    expect(data.claims[0].claim.history.length).toBe(1);
    expect(data.claims[0].links.status).toBe(`https://app.test/api/warranty/claims/${record.id}/status`);
    expect(data.claims[0].claim.photos[0].url).toMatch(/\/files\/photo-p1$/);
    expect((await listGET(new Request("https://app.test/api/warranty/claims", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    expect((await listGET(new Request("https://app.test/api/warranty/claims", { headers: { cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` } }))).status).toBe(403);
    expect((await listGET(new Request("https://app.test/api/warranty/claims", { headers: admin() }))).status).toBe(200);
    expect((await weeklyGET(new Request("https://app.test/api/admin/timesheets/weekly?week=2026-12-02", { headers: auth }))).status).toBe(401);
    const photo = await fileGET(new Request("https://x/f", { headers: auth }), { params: Promise.resolve({ id: record.id, file: "photo-p1" }) });
    expect(photo.headers.get("content-type")).toBe("image/png");
    expect((await fileGET(new Request("https://x/f", { headers: auth }), { params: Promise.resolve({ id: record.id, file: "att-not-on-claim" }) })).status).toBe(404);
  });

  it("status posts: ack, RMA to PO, delivered pushes the office, retry by event_id is safe, closed removes the badge and locks", async () => {
    const { record } = await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    const post = (body: unknown, headers: Record<string, string> = auth) =>
      statusPOST(new Request("https://app.test/x", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: record.id }) });
    const before = sm8Calls().length;
    const ack = await post({ state: "received_by_bot", note: "Evidence complete." });
    expect(ack.status).toBe(201);
    expect((await listGET(new Request("https://app.test/api/warranty/claims?status=new", { headers: auth })).then((r) => r.json()) as { count: number }).count).toBe(0);
    const bad = await post({ state: "teleported" });
    expect(bad.status).toBe(422);
    expect((await post({ state: "rma_issued" })).status).toBe(422);
    const rma = await post({ state: "rma_issued", note: "GoodWe approved.", rma: "RMA-2026-0001", event_id: "evt-1" });
    expect(rma.status).toBe(201);
    expect(job.purchase_order_number).toBe("RMA RMA-2026-0001");
    const retry = await post({ state: "rma_issued", rma: "RMA-2026-0001", event_id: "evt-1" });
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { duplicate: boolean }).duplicate).toBe(true);
    await post({ state: "shipped", tracking: "TT123", eta: "2026-12-10" });
    const delivered = await post({ state: "replacement delivered to site", note: "Signed for by customer." });
    const dj = (await delivered.json()) as { entry: { state: string; servicem8: { officePushed: number } } };
    expect(dj.entry.state).toBe("delivered");
    expect(dj.entry.servicem8.officePushed).toBeGreaterThan(0);
    expect(ts.notifications().some((n) => n.kind === "warranty-delivered" && /Book the return install/.test(n.detail))).toBe(true);
    const notes = sm8Calls().slice(before).filter((c) => c.url.endsWith("/note.json"));
    expect(notes.length).toBe(4);
    expect(String((notes[3].body as { note: string }).note)).toMatch(/^WARRANTY REPLACEMENT DELIVERED TO SITE: GoodWe GW5000-NS S\/N 55000NSU000TEST\. Signed for by customer\. Office: book the return install\./);
    const closed = await post({ state: "closed", note: "Done." }, admin());
    expect(closed.status).toBe(201);
    expect(job.badges).toBe("[]");
    expect((await post({ state: "lodged" })).status).toBe(422);
    const one = await oneGET(new Request("https://app.test/x", { headers: auth }), { params: Promise.resolve({ id: record.id }) });
    const view = (await one.json()) as { status: string; rma: string; tracking: string; claim: { history: { state: string; actor: string }[] } };
    expect(view.status).toBe("closed");
    expect(view.rma).toBe("RMA-2026-0001");
    expect(view.claim.history.map((h) => h.state)).toEqual(["submitted", "received_by_bot", "rma_issued", "shipped", "delivered", "closed"]);
    expect(view.claim.history[5].actor).toBe("office:Kim Admin");
    expect((await oneGET(new Request("https://app.test/x", { headers: auth }), { params: Promise.resolve({ id: "nope" }) })).status).toBe(404);
  });

  it("webhook: skipped silently when unset; when set, POSTs exactly {claim_id, job_number, brand} with the bearer secret", async () => {
    await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    expect(calls.filter((c) => c.url.startsWith("https://hook.test/")).length).toBe(0);
    process.env.WARRANTY_WEBHOOK_URL = "https://hook.test/abc";
    process.env.WARRANTY_WEBHOOK_SECRET = "hook-secret-xyz";
    const seen: { headers: Headers; body: string }[] = [];
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("https://hook.test/")) {
        seen.push({ headers: new Headers(init?.headers), body: String(init?.body) });
        return new Response("", { status: 202 });
      }
      return inner(input, init);
    }) as typeof fetch;
    const { record } = await submitWarrantyClaim(fakeJob, goodwe({ inverterSerial: f("55000NSU000TES2") }), [], "sam-example", new Date(nowMs));
    expect(seen.length).toBe(1);
    expect(seen[0].headers.get("authorization")).toBe("Bearer hook-secret-xyz");
    expect(JSON.parse(seen[0].body)).toEqual({ claim_id: record.id, job_number: "10520", brand: "GoodWe" });
    const h = (await oneGET(new Request("https://app.test/x", { headers: auth }), { params: Promise.resolve({ id: record.id }) }).then((r) => r.json())) as { claim: { history: { servicem8: { webhook: { status: number } } }[] } };
    expect(h.claim.history[0].servicem8.webhook.status).toBe(202);
  });

  it("claim JSON carries contact, install job, battery serials, monitoring, tech, visit date, brand checklist, photo/PDF urls", async () => {
    process.env.APP_ORIGIN = "https://app.test";
    const { record } = await submitWarrantyClaim(fakeJob, goodwe({ batterySerial: f("BAT1, BAT2"), plantName: f("SITE-9"), monitoringAccess: f("Installer access") }), [], "sam-example", new Date(nowMs));
    const c = record.claim;
    expect(c.customer.phone).toBe("0400 000 000");
    expect(c.customer.email).toBe("alex.sample@example.com");
    expect(c.installJob).toBe("9120");
    expect(c.equipment.battery?.serials).toEqual(["BAT1", "BAT2"]);
    expect(c.equipment.monitoring).toMatchObject({ siteId: "SITE-9", access: "Installer access" });
    expect(c.tech.name).toBe("Sam Example");
    expect(c.visitDate).toBe("2026-12-04");
    expect(c.brandChecklist.brand).toBe("GoodWe");
    expect(c.brandChecklist.items.length).toBeGreaterThan(0);
    expect(c.files.pdfUrl).toBe(`https://app.test/api/warranty/claims/${record.id}/files/pdf`);
    expect(c.files.pdfAttachmentUuid).toBeTruthy();
    expect(c.photos[0].url).toBe(`https://app.test/api/warranty/claims/${record.id}/files/photo-p1`);
    expect(c.isTest).toBe(false);
  });

  it("next_action is stored on the claim and the history entry", async () => {
    const { record } = await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    const res = await statusPOST(
      new Request("https://app.test/x", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ state: "info_requested", note: "GoodWe wants a VOC photo.", next_action: "Tech to photo string 1 VOC" }) }),
      { params: Promise.resolve({ id: record.id }) },
    );
    const j = (await res.json()) as { entry: { next_action: string }; claim: { nextAction: string } };
    expect(j.entry.next_action).toBe("Tech to photo string 1 VOC");
    expect(j.claim.nextAction).toBe("Tech to photo string 1 VOC");
    const note = sm8Calls().filter((c) => c.url.endsWith("/note.json")).pop()!;
    expect(String((note.body as { note: string }).note)).toMatch(/Next: Tech to photo string 1 VOC/);
  });

  it("TEST claim: admin only, no job, zero ServiceM8 calls (logs what would be written), labelled, webhook fires, PDF renders", async () => {
    process.env.WARRANTY_WEBHOOK_URL = "https://hook.test/abc";
    process.env.WARRANTY_WEBHOOK_SECRET = "hook-secret-xyz";
    const staff = { cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` };
    expect((await testClaimPOST(new Request("https://app.test/x", { method: "POST", headers: staff }))).status).toBe(403);
    const res = await testClaimPOST(new Request("https://app.test/x", { method: "POST", headers: admin() }));
    expect(res.status).toBe(201);
    const { claimId, jobNumber } = (await res.json()) as { claimId: string; jobNumber: string };
    expect(jobNumber).toMatch(/^TEST-\d{4}$/);
    const hook = calls.filter((c) => c.url.startsWith("https://hook.test/"));
    expect(hook.length).toBe(1);
    expect(hook[0].body).toEqual({ claim_id: claimId, job_number: jobNumber, brand: "GoodWe" });
    const post = (body: unknown) =>
      statusPOST(new Request("https://app.test/x", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: claimId }) });
    await post({ state: "received_by_bot" });
    const rma = (await (await post({ state: "rma_issued", rma: "RMA-T1" })).json()) as { entry: { servicem8: { mode: string; wouldWrite: { note: string; job: unknown } } } };
    expect(rma.entry.servicem8.mode).toBe("test");
    expect(rma.entry.servicem8.wouldWrite.note).toMatch(/RMA-T1/);
    expect(sm8Calls().length).toBe(0);
    const list = (await (await listGET(new Request("https://app.test/api/warranty/claims?status=all", { headers: auth }))).json()) as { claims: { id: string; isTest: boolean; claim: { isTest: boolean } }[] };
    expect(list.claims.find((c) => c.id === claimId)).toMatchObject({ isTest: true, claim: { isTest: true } });
    const pdf = await fileGET(new Request("https://x/f", { headers: auth }), { params: Promise.resolve({ id: claimId, file: "pdf" }) });
    expect(pdf.status).toBe(200);
    expect(Buffer.from(new Uint8Array(await pdf.arrayBuffer()).slice(0, 4)).toString()).toBe("%PDF");
  });

  it("brand table upload: admin only, validated, then used by the claim checks", async () => {
    const post = (body: unknown, headers = admin()) =>
      brandsPOST(new Request("https://app.test/x", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect((await post({ brands: [{ key: "x" }] })).status).toBe(422);
    const staff = { cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` };
    expect((await post({ brands: [] }, staff)).status).toBe(403);
    const ok = await post({ brands: [{ key: "goodwe", name: "GoodWe", match: "goodwe", route: "rma", evidence: ["wholeUnitPhoto"], claimWindowDays: 14, termText: "5 yrs (uploaded)" }] });
    expect(ok.status).toBe(200);
    await submitWarrantyClaim(fakeJob, goodwe({ inverterSerial: f("55000NSU000TES3") }), [], "sam-example", new Date(nowMs));
    expect(brandFor("GoodWe")?.claimWindowDays).toBe(14);
    // A row without "evidence" keeps the built-in evidence list.
    setBrandOverrides([{ key: "goodwe", name: "GoodWe", match: "goodwe", termText: "uploaded" } as never]);
    expect(brandFor("GoodWe")?.evidence).toEqual(["wholeUnitPhoto", "arrayDetails", "installLocation"]);
    expect(brandFor("GoodWe")?.termText).toBe("uploaded");
  });

  it("claim PDF renders with photo pages", async () => {
    const { record } = await submitWarrantyClaim(fakeJob, goodwe(), [], "sam-example", new Date(nowMs));
    const pdf = await renderWarrantyClaim(record.claim, [{ label: "Data plate", dataUrl: PNG }], PNG, new Date(nowMs));
    expect(Buffer.from(pdf.slice(0, 4)).toString()).toBe("%PDF");
  });
});

describe("business days", () => {
  it("skips weekends and WA public holidays", () => {
    // Fri 18 Dec 2026 → Tue 29 Dec 2026: Mon 21, Tue 22, Wed 23, Thu 24, (Fri 25, Mon 28 holidays), Tue 29 = 5
    expect(businessDaysSince("2026-12-18T02:00:00Z", new Date("2026-12-29T02:00:00Z"))).toBe(5);
  });
});

describe("warranty demo fill (mock mode)", () => {
  it("fills a fake GoodWe claim that passes validation", async () => {
    const { applyFormDemoFill } = await import("@/lib/forms/demo");
    const draft = applyFormDemoFill(
      { jobId: "job-10520", templateId: "warranty-claim", values: { jobNumber: f("10520"), clientName: f("Sample: Wattle Way Residence"), siteAddress: f("6 Wattle Way, Coogee WA 6166") }, plates: {}, signage: {}, updatedAt: "" },
      PNG,
    );
    const left = blockingIssues(issuesForDraft(draft, "mock"));
    expect(left.map((i) => `${i.id}: ${i.message}`)).toEqual([]);
  });
});
