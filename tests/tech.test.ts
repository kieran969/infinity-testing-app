import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth";
import { StockCore } from "@/lib/stock/core";
import { useLocalStock } from "@/lib/stock/store";
import { TechCore } from "@/lib/tech/core";
import { useLocalTech } from "@/lib/tech/store";
import { TimesheetCore, type SqlLike } from "@/lib/timesheets/core";
import { useLocalStore } from "@/lib/timesheets/store";
import { cleanClientId, fromSm8Time, mentionHandle, recordUuid, sm8Time } from "@/lib/tech/ids";
import { addMaterials, addNote, checkIn, checkOut, completeJob, jobState, modeFor, onMyWay, onMyWayPreview, phoneCatalogue, runCheckoutReminders } from "@/lib/tech/flow";
import { afterFailure, backoffMs, isRetryable, nextBatch, type OutboxItem } from "@/lib/tech/outbox-logic";
import { auMobile, maskMobile, onMyWayText, smsBlocked, smsSafe } from "@/lib/tech/phone";
import { mockRecords, mockSmsLog, resetTechMock, seedMock } from "@/lib/tech/sm8";
import { DEFAULT_TECH_SETTINGS } from "@/lib/tech/types";
import { techPost } from "@/lib/tech/api";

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

const JOB = "job-10482";
const JOB2 = "job-10490";
const sam: Session = { staffId: "sam-example", name: "Sam Example", role: "staff" };
const kim: Session = { staffId: "kim-admin", name: "Kim Admin", role: "admin" };
let core: TechCore;
let stock: StockCore;
let nowMs = Date.parse("2026-12-06T02:00:00Z"); // 10:00 Perth
const now = () => new Date(nowMs);

beforeEach(() => {
  nowMs = Date.parse("2026-12-06T02:00:00Z");
  delete process.env.SERVICEM8_API_KEY;
  delete process.env.SERVICEM8_ACCESS_TOKEN;
  core = new TechCore(sqlite(), now);
  stock = new StockCore(sqlite(), now);
  useLocalTech(core);
  useLocalStock(stock);
  useLocalStore(new TimesheetCore(sqlite(), now));
  resetTechMock();
});
afterEach(() => {
  useLocalTech(null);
  useLocalStock(null);
  useLocalStore(null);
  vi.unstubAllGlobals();
  delete process.env.SERVICEM8_API_KEY;
  delete process.env.SERVICEM8_ACCESS_TOKEN;
});

const activities = () => mockRecords("jobactivity");
const notes = () => mockRecords("note");

describe("ids", () => {
  it("makes stable uuid-shaped ids per action and clientId", async () => {
    const a = recordUuid("note", "abc123");
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(recordUuid("note", "abc123")).toBe(a);
    expect(recordUuid("photo", "abc123")).not.toBe(a);
    expect(recordUuid("material", "abc123", 1)).not.toBe(recordUuid("material", "abc123", 0));
  });
  it("Perth times both ways, handles and client ids", () => {
    expect(sm8Time(new Date("2026-12-06T02:05:09Z"))).toBe("2026-12-06 10:05:09");
    expect(fromSm8Time("2026-12-06 10:05:09")).toBe("2026-12-06T02:05:09.000Z");
    expect(fromSm8Time("0000-00-00 00:00:00")).toBeNull();
    expect(mentionHandle("Jo", "Van Tester")).toBe("@JoVanTester");
    expect(() => cleanClientId("x")).toThrow();
    expect(cleanClientId("abc-123:x")).toBe("abc-123:x");
  });
});

describe("settings and gating", () => {
  it("defaults: every feature on, no jobs, not all jobs", () => {
    expect(core.getSettings()).toMatchObject({ allowJobs: [], allJobs: false, remindAfterHours: 9 });
    expect(core.getSettings().features.onmyway).toBe(true);
  });
  it("live writes only on allowlisted jobs until all-jobs; off beats everything", () => {
    process.env.SERVICEM8_API_KEY = "test-not-real";
    const s = { ...DEFAULT_TECH_SETTINGS, allowJobs: ["9999"] };
    expect(modeFor(s, "notes", "9999")).toBe("live");
    expect(modeFor(s, "notes", "1234")).toBe("not-enabled");
    expect(modeFor({ ...s, allJobs: true }, "notes", "1234")).toBe("live");
    expect(modeFor({ ...s, features: { ...s.features, notes: false } }, "notes", "9999")).toBe("off");
    const saved = core.saveSettings({ allowJobs: ["#9999", "bad job!", "9999"] });
    expect(saved.allowJobs).toEqual(["9999"]);
  });
  it("refuses when the feature is switched off", async () => {
    core.saveSettings({ features: { ...DEFAULT_TECH_SETTINGS.features, notes: false } });
    await expect(addNote(sam, { clientId: "note-off-1", jobUuid: JOB, text: "hi" })).rejects.toMatchObject({ status: 403 });
  });
  it("only the office can act as someone else", async () => {
    await expect(addNote(sam, { clientId: "note-as-1", jobUuid: JOB, text: "hi", actAs: "alex-sample" })).rejects.toMatchObject({ status: 403 });
    const r = await addNote(kim, { clientId: "note-as-2", jobUuid: JOB, text: "hi", actAs: "alex-sample" });
    expect(r.ok).toBe(true);
  });
});

describe("check in / out = ServiceM8 job activity", () => {
  it("check-in writes a recorded jobactivity for the tech's staff uuid, open until check-out", async () => {
    const r = await checkIn(sam, { clientId: "ci-000001", jobUuid: JOB, travelSec: 900 }, now());
    expect(r.ok).toBe(true);
    const a = activities().find((x) => x.uuid === r.activityUuid)!;
    expect(a).toMatchObject({ job_uuid: JOB, activity_was_recorded: 1, activity_was_scheduled: 0, start_date: "2026-12-06 10:00:00", end_date: "0000-00-00 00:00:00", travel_time_in_seconds: 900 });
    expect(a.staff_uuid).toBeTruthy();
    // replay = no second activity
    const again = await checkIn(sam, { clientId: "ci-000001", jobUuid: JOB }, now());
    expect(again.duplicate).toBe(true);
    expect(activities()).toHaveLength(1);
    nowMs += 2 * 3600_000;
    const out = await checkOut(sam, { clientId: "co-000001", jobUuid: JOB, checkinClientId: "ci-000001" }, now());
    expect(out.ok).toBe(true);
    expect(activities()[0].end_date).toBe("2026-12-06 12:00:00");
    expect(core.openCheckins()).toHaveLength(0);
  });
  it("if ServiceM8 already shows them checked in (ServiceM8 app), reflects it instead of duplicating", async () => {
    const staff = activities.length; // noop
    void staff;
    seedMock("jobactivity", "sm8-app-act-1", { job_uuid: JOB, staff_uuid: "", activity_was_recorded: "1", activity_was_scheduled: "0", start_date: "2026-12-06 09:30:00", end_date: "0000-00-00 00:00:00" });
    // staff uuid must be the tech's
    const st = (await jobState(sam, JOB)) as { actor: { id: string } };
    expect(st.actor.id).toBe("sam-example");
    const samUuid = (await import("@/lib/accounts")).accountById("sam-example")!.sm8Uuid;
    seedMock("jobactivity", "sm8-app-act-1", { job_uuid: JOB, staff_uuid: samUuid, activity_was_recorded: "1", activity_was_scheduled: "0", start_date: "2026-12-06 09:30:00", end_date: "0000-00-00 00:00:00" });
    const r = await checkIn(sam, { clientId: "ci-000002", jobUuid: JOB }, now());
    expect(r).toMatchObject({ ok: true, reflected: true, activityUuid: "sm8-app-act-1" });
    expect(activities()).toHaveLength(1);
    // state shows it as the open check-in, from ServiceM8
    const s2 = (await jobState(sam, JOB)) as { open: { activityUuid: string; fromServiceM8: boolean }[] };
    expect(s2.open[0]).toMatchObject({ activityUuid: "sm8-app-act-1", fromServiceM8: true });
    // and checking out from the app closes that same ServiceM8 activity
    nowMs += 3600_000;
    const out = await checkOut(sam, { clientId: "co-000002", jobUuid: JOB, checkinClientId: "sm8:sm8-app-act-1" }, now());
    expect(out.conflict).toBeUndefined();
    expect(activities()[0].end_date).toBe("2026-12-06 11:00:00");
  });
  it("drops an app check-in that ServiceM8 has since closed (office/SM8 app checked them out)", async () => {
    const r = await checkIn(sam, { clientId: "ci-000003", jobUuid: JOB }, now());
    seedMock("jobactivity", String(r.activityUuid), { ...activities()[0], end_date: "2026-12-06 10:30:00" });
    nowMs += 3600_000;
    const s = (await jobState(sam, JOB)) as { open: unknown[] };
    expect(s.open).toHaveLength(0);
    expect(core.getCheckin(String(r.activityUuid))?.closedBy).toBe("servicem8");
  });
  it("checking in elsewhere checks out of the last job at the same moment", async () => {
    await checkIn(sam, { clientId: "ci-000004", jobUuid: JOB }, now());
    nowMs += 3600_000;
    await checkIn(sam, { clientId: "ci-000005", jobUuid: JOB2 }, now());
    const first = activities().find((a) => a.job_uuid === JOB)!;
    expect(first.end_date).toBe("2026-12-06 11:00:00");
    expect(core.openCheckins("sam-example").map((c) => c.jobUuid)).toEqual([JOB2]);
  });
  it("check-out keeps the office's time if ServiceM8 already has one", async () => {
    const r = await checkIn(sam, { clientId: "ci-000006", jobUuid: JOB }, now());
    // close in ServiceM8 but keep the app's copy open (no sync in between)
    seedMock("jobactivity", String(r.activityUuid), { ...activities()[0], end_date: "2026-12-06 10:20:00" });
    nowMs += 3600_000;
    const out = await checkOut(sam, { clientId: "co-000006", jobUuid: JOB, checkinClientId: "ci-000006" }, now());
    expect(activities()[0].end_date).toBe("2026-12-06 10:20:00");
    expect(out.ok).toBe(true);
  });
  it("forgotten check-out: keeps reminding hourly from 17:00, never closes, picks up ServiceM8-app check-ins", async () => {
    const samUuid = (await import("@/lib/accounts")).accountById("sam-example")!.sm8Uuid;
    seedMock("jobactivity", "sm8-app-act-2", { job_uuid: JOB, staff_uuid: samUuid, activity_was_recorded: "1", start_date: "2026-12-06 08:00:00", end_date: "0000-00-00 00:00:00" });
    nowMs = Date.parse("2026-12-06T09:05:00Z"); // 17:05 Perth
    const a = await runCheckoutReminders(now());
    expect(a.sent).toBe(1);
    expect(core.getCheckin("sm8-app-act-2")).toMatchObject({ reminders: 1, endAt: null });
    nowMs += 30 * 60_000;
    expect((await runCheckoutReminders(now())).sent).toBe(0);
    nowMs += 35 * 60_000;
    expect((await runCheckoutReminders(now())).sent).toBe(1);
    expect(activities()[0].end_date).toBe("0000-00-00 00:00:00");
    nowMs = Date.parse("2026-12-06T15:00:00Z"); // 23:00 quiet
    expect((await runCheckoutReminders(now())).sent).toBe(0);
  });
});

describe("notes, materials, completion", () => {
  it("note carries the tech's name, action flag; replay is a no-op", async () => {
    const r = await addNote(sam, { clientId: "note-00001", jobUuid: JOB, text: "Isolator replaced", actionRequired: true });
    expect(notes()[0]).toMatchObject({ related_object: "job", related_object_uuid: JOB, action_required: "1" });
    expect(String(notes()[0].note)).toMatch(/^Sam Example \(Infinity App\): Isolator replaced$/);
    expect((await addNote(sam, { clientId: "note-00001", jobUuid: JOB, text: "Isolator replaced" })).duplicate).toBe(true);
    expect(notes()).toHaveLength(1);
    expect(r.refs[0]).toMatch(/^note:/);
  });
  it("phone catalogue has no prices; materials get catalogue price server-side; van stock deducted once", async () => {
    const cat = await phoneCatalogue();
    expect(JSON.stringify(cat)).not.toMatch(/price|cost|12\.50/);
    const r = await addMaterials(sam, { clientId: "mat-00001", jobUuid: JOB, lines: [{ materialUuid: "mat-mc4", qty: 2 }] });
    expect(r.ok).toBe(true);
    const jm = mockRecords("jobmaterial");
    expect(jm).toHaveLength(1);
    expect(jm[0]).toMatchObject({ material_uuid: "mat-mc4", quantity: "2", price: "12.50", displayed_amount: "12.50", displayed_amount_is_tax_inclusive: "0" });
    expect(JSON.stringify(r)).not.toMatch(/12\.50|price/);
    await addMaterials(sam, { clientId: "mat-00001", jobUuid: JOB, lines: [{ materialUuid: "mat-mc4", qty: 2 }] });
    expect(mockRecords("jobmaterial")).toHaveLength(1);
    expect(stock.listPending({}).filter((p) => p.jobUuid === JOB)).toHaveLength(1);
  });
  it("completion needs work done, appends, sets Completed, checks out first", async () => {
    await expect(completeJob(sam, { clientId: "cmp-00001", jobUuid: JOB, workDone: "ok" })).rejects.toThrow();
    await checkIn(sam, { clientId: "ci-000007", jobUuid: JOB }, now());
    seedMock("job", JOB, { ...mockRecords("job").find((j) => j.uuid === JOB)!, work_done_description: "Office note: bring ladder", status: "Work Order" });
    nowMs += 3600_000;
    const r = await completeJob(sam, { clientId: "cmp-00002", jobUuid: JOB, workDone: "Replaced DC isolator, tested OK." }, now());
    expect(r.ok).toBe(true);
    const job = mockRecords("job").find((j) => j.uuid === JOB)!;
    expect(job.status).toBe("Completed");
    expect(String(job.work_done_description)).toMatch(/Office note: bring ladder[\s\S]*Replaced DC isolator/);
    expect(activities()[0].end_date).not.toBe("0000-00-00 00:00:00");
    const again = await completeJob(sam, { clientId: "cmp-00003", jobUuid: JOB, workDone: "Something else here" }, now());
    expect(again.conflict).toBeTruthy();
  });
});

describe("on my way SMS (ServiceM8 SMS)", () => {
  const seedContact = (mobile: string) => seedMock("jobcontact", "jc-1", { job_uuid: JOB, first: "Pat", last: "Demo", mobile, type: "JOB" });
  it("phone rules: AU mobiles only, never the dummy test number", () => {
    expect(auMobile("0491 570 156")).toBe("+61491570156");
    expect(auMobile("+61 491 570 156")).toBe("+61491570156");
    expect(auMobile("08 9000 0000")).toBeNull();
    expect(smsBlocked(auMobile("0400000000"))).toMatch(/dummy/);
    expect(smsBlocked(auMobile("+61400000000"))).toMatch(/dummy/);
    expect(maskMobile("+61491570156")).toBe("0491 *** 156");
    expect(smsSafe("TEST – it’s")).toBe("TEST - it's");
  });
  it("wording: ServiceM8 template if there is one, else standard", () => {
    expect(onMyWayText({ first: "Pat", tech: "Sam Example", vendor: "Acme", eta: 20, templates: [] }).text).toBe("Hi Pat, Sam from Acme is on the way and should be with you in about 20 minutes.");
    const t = onMyWayText({ first: "Pat", tech: "Sam Example", vendor: "Acme", eta: 15, templates: [{ name: "On My Way", message: "Hi {job.contact_first}, {staff.first} is {eta} away. {vendor.name}" }] });
    expect(t).toEqual({ text: "Hi Pat, Sam is 15 minutes away. Acme", template: "On My Way" });
  });
  it("preview never sends; send needs explicit confirm and the exact previewed text", async () => {
    nowMs = Date.now();
    seedContact("0491570156");
    const p = await onMyWayPreview(sam, { jobUuid: JOB, eta: 20 });
    expect(p).toMatchObject({ to: "0491 *** 156", blocked: "", dryRun: false });
    expect(mockSmsLog()).toHaveLength(0);
    await expect(onMyWay(sam, { clientId: "omw-000001", jobUuid: JOB, eta: 20, message: p.message })).rejects.toThrow(/Confirm/);
    const bad = await onMyWay(sam, { clientId: "omw-000002", jobUuid: JOB, eta: 20, message: "different", confirmed: true });
    expect(bad.ok).toBe(false);
    expect(mockSmsLog()).toHaveLength(0);
    const ok = await onMyWay(sam, { clientId: "omw-000003", jobUuid: JOB, eta: 20, message: p.message, confirmed: true });
    expect(ok).toMatchObject({ ok: true, sent: true });
    expect(mockSmsLog()).toEqual([{ to: "+61491570156", message: p.message, jobUuid: JOB }]);
    // replay = no second SMS
    await onMyWay(sam, { clientId: "omw-000003", jobUuid: JOB, eta: 20, message: p.message, confirmed: true });
    expect(mockSmsLog()).toHaveLength(1);
    // a second tap within 30 min asks first
    const twice = await onMyWay(sam, { clientId: "omw-000004", jobUuid: JOB, eta: 20, message: p.message, confirmed: true });
    expect(twice).toMatchObject({ ok: false });
    expect(twice.sentRecently).toBeTruthy();
    expect(mockSmsLog()).toHaveLength(1);
  });
  it("never sends to the dummy test number", async () => {
    seedContact("0400 000 000");
    const p = await onMyWayPreview(sam, { jobUuid: JOB, eta: 10 });
    expect(p.blocked).toMatch(/dummy/);
    const r = await onMyWay(sam, { clientId: "omw-000005", jobUuid: JOB, eta: 10, message: p.message, confirmed: true });
    expect(r.ok).toBe(false);
    expect(mockSmsLog()).toHaveLength(0);
  });
  it("is not an outbox/offline op and the API needs confirmed:true", async () => {
    seedContact("0491570156");
    await expect(techPost(sam, "onmyway", { clientId: "omw-000006", jobUuid: JOB, eta: 20, message: "x" })).rejects.toThrow();
    expect(mockSmsLog()).toHaveLength(0);
  });
  it("live without ServiceM8 OAuth (publish_sms) is a dry run that sends nothing", async () => {
    const { sendSm8Sms } = await import("@/lib/tech/sm8");
    process.env.SERVICEM8_API_KEY = "test-not-real";
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await sendSm8Sms("+61491570156", "hi", JOB);
    expect(r).toMatchObject({ sent: false, dryRun: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    process.env.SERVICEM8_ACCESS_TOKEN = "oauth-test";
    fetchSpy.mockResolvedValue(new Response("{}", { status: 200 }));
    const r2 = await sendSm8Sms("+61491570156", "hi", JOB);
    expect(r2.sent).toBe(true);
    expect(fetchSpy.mock.calls[0][0]).toBe("https://api.servicem8.com/platform_service_sms");
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ to: "+61491570156", message: "hi", regardingJobUUID: JOB });
  });
});

describe("outbox logic", () => {
  let seq = 0;
  const item = (o: Partial<OutboxItem>): OutboxItem => ({ clientId: "c" + Math.random().toString(36).slice(2, 8), seq: ++seq, kind: "note", jobUuid: JOB, jobNumber: "1", label: "", body: {}, at: new Date().toISOString(), attempts: 0, state: "waiting", nextAt: 0, error: "", ...o }) as OutboxItem;
  it("keeps per-job order; a failed check-in blocks its job only", () => {
    const a = item({ kind: "checkin", state: "failed" });
    const b = item({ kind: "note" });
    const c = item({ kind: "note", jobUuid: JOB2 });
    const batch = nextBatch([a, b, c], Date.now());
    expect(batch.map((x) => x.clientId)).toEqual([c.clientId]);
  });
  it("retries network/5xx/429, not 4xx; backs off", () => {
    expect(isRetryable(0)).toBe(true);
    expect(isRetryable(503)).toBe(true);
    expect(isRetryable(429)).toBe(true);
    expect(isRetryable(422)).toBe(false);
    expect(backoffMs(1)).toBeLessThan(backoffMs(4));
    const f = afterFailure(item({}), 422, "bad", Date.now());
    expect(f.state).toBe("failed");
  });
});
