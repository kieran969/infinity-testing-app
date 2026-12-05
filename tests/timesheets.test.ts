import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountById, accountForPin, demoAccounts, hashPin, parseAccounts, timesheetStaff } from "@/lib/accounts";
import { cookieName, sessionCookie, sessionFrom } from "@/lib/auth";
import { renderTimesheetWeek } from "@/lib/pdf/timesheet";
import { kmBetween, mockEvents, nearestCheck, sm8Instant } from "@/lib/servicem8/crosscheck";
import { blockLeave, leaveWrites } from "@/lib/servicem8/leave-block";
import { smsStatus, toE164Au } from "@/lib/sms/ghl";
import { weekCsv, weekGrid } from "@/lib/timesheets/calc";
import { TimesheetCore, type SqlLike } from "@/lib/timesheets/core";
import { cancel, decide, runReminders, submitLeave } from "@/lib/timesheets/flow";
import { useLocalStore } from "@/lib/timesheets/store";
import { isWorkday, perthInstant, publicHoliday, weekStart } from "@/lib/timesheets/time";
import { ValidationError, type Leave } from "@/lib/timesheets/types";
import { GET as weeklyGET } from "@/app/api/admin/timesheets/weekly/route";
import { POST as authPOST } from "@/app/api/auth/route";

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

// Wed 2 Dec 2026, 10:00 Perth
let nowMs = Date.parse("2026-12-02T02:00:00Z");
const clock = () => new Date(nowMs);
let core: TimesheetCore;

beforeEach(() => {
  nowMs = Date.parse("2026-12-02T02:00:00Z");
  core = new TimesheetCore(sqlite(), clock);
  useLocalStore(core);
  process.env.PIN_PEPPER = "test-pepper";
});
afterEach(() => {
  useLocalStore(null);
  delete process.env.STAFF_ACCOUNTS;
  delete process.env.TIMESHEET_EXPORT_TOKEN;
  delete process.env.PIN_PEPPER;
});

const issues = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ValidationError) return e.issues;
    throw e;
  }
  return null;
};

describe("WA calendar", () => {
  it("knows public holidays and the week start", () => {
    expect(publicHoliday("2026-12-25")).toMatch(/Christmas/);
    expect(publicHoliday("2026-12-28")).toBeTruthy(); // Boxing Day additional day
    expect(isWorkday("2026-12-05")).toBe(false);
    expect(isWorkday("2026-12-02")).toBe(true);
    expect(weekStart("2026-12-06")).toBe("2026-11-30");
  });
});

describe("check in / out", () => {
  it("records times, GPS, breaks and hours", () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "06:58"));
    core.clockAction("sam-example", { action: "in", gps: { lat: -31.95, lng: 115.86, acc: 12 } });
    nowMs = Date.parse(perthInstant("2026-12-02", "12:00"));
    core.clockAction("sam-example", { action: "break-start" });
    nowMs = Date.parse(perthInstant("2026-12-02", "12:30"));
    core.clockAction("sam-example", { action: "break-end" });
    nowMs = Date.parse(perthInstant("2026-12-02", "15:28"));
    const e = core.clockAction("sam-example", { action: "out", gps: null, gpsNote: "Location permission denied" });
    expect(e.startGps?.acc).toBe(12);
    expect(e.endGps).toBeNull();
    expect(e.endGpsNote).toBe("Location permission denied");
    const grid = weekGrid("2026-11-30", [{ id: "sam-example", name: "Sam" }], [e], [], 7.6, "2026-12-02");
    const wed = grid[0].days[2];
    expect(wed.start).toBe("06:58");
    expect(wed.breakMin).toBe(30);
    expect(wed.hours).toBe(8);
    expect(wed.flags).toContain("no GPS out");
    expect(wed.startMap).toBe("https://maps.google.com/?q=-31.95,115.86");
  });

  it("rejects doubles, future times and out-before-in, in red-field form", () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "07:00"));
    expect(issues(() => core.clockAction("sam-example", { action: "out" }))).toHaveProperty("action");
    core.clockAction("sam-example", { action: "in" });
    expect(issues(() => core.clockAction("sam-example", { action: "in" }))!.action).toMatch(/Already checked in/);
    expect(issues(() => core.clockAction("sam-example", { action: "out", day: "2026-12-02", time: "06:00" }))!.time).toMatch(/after the start/);
    expect(issues(() => core.clockAction("sam-example", { action: "out", day: "2026-12-02", time: "23:00" }))!.time).toMatch(/future/);
  });

  it("flags typed times as entered late and queued ones as offline; ignores repeats", () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "18:00"));
    const a = core.clockAction("alex-sample", { action: "in", day: "2026-12-02", time: "07:15", late: true });
    expect(a.startLate).toBe(true);
    const b = core.clockAction("alex-sample", { action: "out", day: "2026-12-02", time: "15:45", late: true, breakMinutes: 30 });
    expect(b.endLate).toBe(true);
    const grid = weekGrid("2026-11-30", [{ id: "alex-sample", name: "Alex" }], [b], [], 7.6, "2026-12-02");
    expect(grid[0].days[2].hours).toBe(8);
    expect(grid[0].days[2].flags).toEqual(expect.arrayContaining(["late in", "late out"]));
    // Offline queue: happened at 07:00, arrives at 09:00 the next day; sending twice does not double up.
    nowMs = Date.parse(perthInstant("2026-12-03", "09:00"));
    const at = perthInstant("2026-12-03", "07:00");
    const c1 = core.clockAction("sam-example", { action: "in", at, clientId: "q1" });
    const c2 = core.clockAction("sam-example", { action: "in", at, clientId: "q1" });
    expect(c1.startSource).toBe("offline");
    expect(c2.id).toBe(c1.id);
  });

  it("office edits need a reason and are audited", () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "08:00"));
    core.clockAction("jo-tester", { action: "in" });
    expect(issues(() => core.editEntry("Kim", "jo-tester", "2026-12-02", { start: "07:00", end: "15:00", breakMinutes: 30 }, ""))).toHaveProperty("reason");
    const e = core.editEntry("Kim", "jo-tester", "2026-12-02", { start: "07:00", end: "15:00", breakMinutes: 30 }, "forgot to check in");
    expect(e!.edited).toBe(true);
    const audit = core.auditFor("2026-11-30", "2026-12-06");
    expect(audit[0].reason).toBe("forgot to check in");
    expect(audit[0].before).toContain(perthInstant("2026-12-02", "08:00").slice(0, 16));
    expect(audit[0].after).toContain(perthInstant("2026-12-02", "07:00").slice(0, 16));
  });
});

describe("leave", () => {
  it("sick leave is approved straight away, the admin is notified, ServiceM8 block stays off", async () => {
    const sam = accountById("sam-example")!;
    const { leave, notified } = await submitLeave(sam, { type: "sick", startDay: "2026-12-02", endDay: "2026-12-02", note: "flu", certificate: { mime: "image/jpeg", base64: "AAAA" } });
    expect(leave.status).toBe("approved");
    expect(leave.hasCertificate).toBe(true);
    expect(leave.sm8Status).toMatch(/not sent|mock/);
    expect(notified.map((n) => n.staffId)).toContain("kim-admin");
    expect(core.certificate(leave.id)!.base64).toBe("AAAA");
  });

  it("validates in plain words", () => {
    const i = issues(() => core.requestLeave("sam-example", { type: "personal", startDay: "2026-12-04", endDay: "2026-12-03", note: "" }));
    expect(i!.endDay).toMatch(/before/);
    expect(i!.note).toMatch(/note/);
    expect(issues(() => core.requestLeave("sam-example", { type: "annual", startDay: "2026-12-05", endDay: "2026-12-06" }))!.endDay).toMatch(/weekends/);
    expect(issues(() => core.requestLeave("sam-example", { type: "annual", startDay: "2026-12-07", endDay: "2026-12-07", certificate: { mime: "image/jpeg", base64: "A" } }))!.certificate).toBeTruthy();
    expect(issues(() => core.requestLeave("sam-example", { type: "annual", startDay: "2026-12-07", endDay: "2026-12-08", partDay: true, hours: 3 }))!.partDay).toBeTruthy();
  });

  it("annual leave waits for approval, the decision is pushed to the person, cancel undoes it", async () => {
    const alex = accountById("alex-sample")!;
    const { leave } = await submitLeave(alex, { type: "annual", startDay: "2026-12-21", endDay: "2026-12-29" });
    expect(leave.status).toBe("pending");
    expect(issues(() => core.requestLeave("alex-sample", { type: "unpaid", startDay: "2026-12-22", endDay: "2026-12-22" }))!.startDay).toMatch(/already/);
    const ok = await decide("Kim Admin (kim-admin)", leave.id, "approved");
    expect(ok.status).toBe("approved");
    expect(ok.sm8Status).toBeTruthy();
    expect(core.notifications().some((n) => n.staffId === "alex-sample" && /leave/.test(n.kind))).toBe(true);
    await expect(cancel("alex-sample", false, leave.id)).rejects.toThrow();
    const c = await cancel("Kim Admin (kim-admin)", true, leave.id, "changed plans");
    expect(c.status).toBe("cancelled");
  });

  it("declines need a note", async () => {
    const alex = accountById("alex-sample")!;
    const { leave } = await submitLeave(alex, { type: "unpaid", startDay: "2026-12-14", endDay: "2026-12-14" });
    await expect(decide("Kim", leave.id, "declined", "")).rejects.toThrow();
    expect((await decide("Kim", leave.id, "declined", "Busy week")).status).toBe("declined");
  });

  it("leave shows on the grid with hours; weekends and public holidays count 0", () => {
    const l = core.requestLeave("sam-example", { type: "annual", startDay: "2026-12-24", endDay: "2026-12-29" });
    core.decideLeave(l.id, "Kim", "approved");
    const part = core.requestLeave("alex-sample", { type: "personal", startDay: "2026-12-24", endDay: "2026-12-24", partDay: true, hours: 3.5, note: "school pickup" });
    const rows = weekGrid("2026-12-21", [{ id: "sam-example", name: "Sam" }, { id: "alex-sample", name: "Alex" }], [], core.listLeave({}), 7.6, "2026-12-21");
    // 24 Thu 7.6, 25 Fri PH 0, 26/27 weekend 0, 28 Mon (Boxing Day additional) PH 0
    expect(rows[0].leaveTotal).toBe(7.6);
    expect(rows[0].leave.Annual).toBe(7.6);
    expect(rows[1].days[3].leave[0]).toMatchObject({ label: "Personal/Carer's", hours: 3.5, status: "pending" });
    const csv = weekCsv("2026-12-21", rows);
    expect(csv.split("\n")[0]).toMatch(/Leave type/i);
    expect(csv).toContain("Annual");
    expect(part.status).toBe("pending");
  });
});

describe("ServiceM8 leave block (mock only, flag off by default)", () => {
  const leave = { id: 7, staffId: "sam-example", type: "annual", startDay: "2026-12-07", endDay: "2026-12-09", partDay: false, hours: null, note: "", status: "approved" } as unknown as Leave;
  const who = { sm8Uuid: "mock-staff-sam", name: "Sam Example" };

  it("availability mode writes one staff-leave record for the range", () => {
    const w = leaveWrites(leave, who, "availability");
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ method: "POST", path: "availability.json" });
    expect(w[0].body).toMatchObject({ regarding_object: "staff", regarding_object_uuid: "mock-staff-sam", availability_type: "staff-annual-leave", start_timestamp: "2026-12-07 00:00:00", end_timestamp: "2026-12-09 23:59:59" });
  });

  it("jobactivity mode writes a scheduled block per working day", () => {
    process.env.LEAVE_SM8_JOB_UUID = "mock-leave-job";
    const w = leaveWrites(leave, who, "jobactivity");
    delete process.env.LEAVE_SM8_JOB_UUID;
    expect(w).toHaveLength(3);
    expect(w[0].body).toMatchObject({ job_uuid: "mock-leave-job", staff_uuid: "mock-staff-sam", start_date: "2026-12-07 07:00:00", end_date: "2026-12-07 14:36:00", activity_was_scheduled: 1 });
  });

  it("never sends while the flag is off", async () => {
    const r = await blockLeave(leave, who);
    expect(r.mode).toBe("off");
    expect(r.created).toEqual([]);
  });
});

describe("reminders", () => {
  it("7am reminds only people not checked in and not on leave, with a late-entry link", async () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "07:00"));
    core.clockAction("sam-example", { action: "in" });
    const l = core.requestLeave("jo-tester", { type: "sick", startDay: "2026-12-02", endDay: "2026-12-02" });
    expect(l.status).toBe("approved");
    const r = await runReminders("in", clock());
    expect(r.sent.map((s) => s.staffId)).toEqual(["alex-sample"]);
    expect(r.skippedStaff.map((s) => s.why)).toEqual(expect.arrayContaining(["checked in", "on leave (app)"]));
    const log = core.notifications().find((n) => n.staffId === "alex-sample")!;
    expect(log.detail).toContain("/time/late?kind=in&day=2026-12-02");
    // The cron firing twice does not double-send
    expect((await runReminders("in", clock())).skipped).toBe("already ran");
  });

  it("skips WA public holidays and weekends", async () => {
    expect((await runReminders("in", new Date(perthInstant("2026-12-25", "07:00")))).skipped).toMatch(/public holiday/);
    expect((await runReminders("out", new Date(perthInstant("2026-12-05", "18:00")))).skipped).toBe("weekend");
  });

  it("6pm asks for start and finish if they never checked in", async () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "18:00"));
    const r = await runReminders("out", clock(), { dryRun: true });
    expect(r.sent.length).toBe(3);
    await runReminders("out", clock());
    expect(core.notifications().some((n) => (n.detail || "").includes("kind=both"))).toBe(true);
  });
});

describe("personal PINs and sessions", () => {
  it("hashes PINs, finds the person, and a new PIN logs old phones out", () => {
    process.env.STAFF_ACCOUNTS = JSON.stringify([{ id: "a", name: "A Person", role: "staff", timesheet: true, mobile: "", sm8Uuid: "", pinHash: hashPin("123456") }]);
    const a = accountForPin("123456")!;
    expect(a.id).toBe("a");
    expect(accountForPin("654321")).toBeUndefined();
    expect(accountForPin("1234")).toBeUndefined();
    const cookie = `${cookieName()}=${sessionCookie(a)}`;
    expect(sessionFrom(cookie)?.staffId).toBe("a");
    process.env.STAFF_ACCOUNTS = JSON.stringify([{ id: "a", name: "A Person", role: "staff", timesheet: true, mobile: "", sm8Uuid: "", pinHash: hashPin("777777") }]);
    expect(sessionFrom(cookie)).toBeNull();
    expect(demoAccounts()).toBeNull(); // real accounts never show demo PINs
  });

  it("mock mode uses the fake example accounts", () => {
    expect(timesheetStaff().map((s) => s.name)).toEqual(["Sam Example", "Alex Sample", "Jo Tester"]);
    expect(parseAccounts(JSON.stringify([{ id: "x", name: "X", role: "staff", pin: "111111" }]))[0].pinHash).toBe(hashPin("111111"));
  });

  it("throttles wrong PINs", async () => {
    const post = (pin: string) => authPOST(new Request("http://x/api/auth", { method: "POST", headers: { "cf-connecting-ip": "1.2.3.4" }, body: JSON.stringify({ pin }) }));
    for (let i = 0; i < 8; i++) expect((await post("000000")).status).toBe(401);
    expect((await post("111111")).status).toBe(429);
    expect((await authPOST(new Request("http://x/api/auth", { method: "POST", headers: { "cf-connecting-ip": "9.9.9.9" }, body: JSON.stringify({ pin: "111111" }) }))).status).toBe(200);
  });
});

describe("weekly export", () => {
  it("needs the bearer token or an admin session", async () => {
    process.env.TIMESHEET_EXPORT_TOKEN = "t".repeat(40);
    expect((await weeklyGET(new Request("http://x/api/admin/timesheets/weekly?week=2026-12-02"))).status).toBe(401);
    expect((await weeklyGET(new Request("http://x/api/admin/timesheets/weekly?week=2026-12-02", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    const staff = `${cookieName()}=${sessionCookie(accountById("sam-example")!)}`;
    expect((await weeklyGET(new Request("http://x/api/admin/timesheets/weekly", { headers: { cookie: staff } }))).status).toBe(401);
    const csv = await weeklyGET(new Request("http://x/api/admin/timesheets/weekly?week=2026-12-02&format=csv", { headers: { authorization: `Bearer ${"t".repeat(40)}` } }));
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toContain("2026-11-30");
    const pdf = await weeklyGET(new Request("http://x/api/admin/timesheets/weekly?week=2026-12-02&format=pdf", { headers: { cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` } }));
    expect(pdf.status).toBe(200);
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
  });

  it("renders a PDF with leave and flags", async () => {
    nowMs = Date.parse(perthInstant("2026-12-02", "18:00"));
    const e = core.clockAction("alex-sample", { action: "in", day: "2026-12-02", time: "07:00", late: true });
    const rows = weekGrid("2026-11-30", [{ id: "alex-sample", name: "Alex" }], [e], [], 7.6, "2026-12-02");
    const bytes = await renderTimesheetWeek("2026-11-30", rows);
    expect(bytes.length).toBeGreaterThan(1000);
  });
});

describe("ServiceM8 cross-check (read-only, clock and job records)", () => {
  it("finds the nearest record and flags > 30 min or > 1 km", () => {
    const ev = mockEvents("2026-11-30").filter((e) => e.staffUuid === "mock-staff-alex");
    const late = nearestCheck(perthInstant("2026-12-02", "07:00"), null, "in", ev)!;
    expect(late.label).toBe("SM8 job check-in");
    expect(late.minutesOff).toBe(-20);
    expect(late.mismatch).toBe(false);
    const far = nearestCheck(perthInstant("2026-12-02", "07:30"), { lat: -31.95, lng: 115.86 }, "in", ev)!;
    expect(far.mismatch).toBe(true);
    expect(far.why).toMatch(/km/);
    const sam = mockEvents("2026-11-30").filter((e) => e.staffUuid === "mock-staff-sam");
    expect(nearestCheck(perthInstant("2026-12-02", "16:30"), null, "out", sam)!.why).toMatch(/59 min earlier/);
    expect(nearestCheck(perthInstant("2026-12-05", "07:00"), null, "in", sam)).toBeNull();
    expect(sm8Instant("0000-00-00 00:00:00")).toBe("");
    expect(sm8Instant("")).toBe("");
    expect(sm8Instant("2026-12-02 06:40:00")).toBe(perthInstant("2026-12-02", "06:40"));
    expect(kmBetween({ lat: -31.95, lng: 115.86 }, { lat: -32.0569, lng: 115.7439 })).toBeGreaterThan(10);
  });
});

describe("SMS fallback is off", () => {
  it("reports what it needs", () => {
    expect(smsStatus().enabled).toBe(false);
    expect(smsStatus().missing).toEqual(expect.arrayContaining(["GHL_API_KEY", "GHL_LOCATION_ID"]));
    expect(toE164Au("0400 000 001")).toBe("+61400000001");
  });
});

describe("Staff & PINs", () => {
  it("a reset stores the new PIN hashed, the old PIN and old phone stop working, status shows sign-in", async () => {
    const { refreshPinOverrides, accountForPin: forPin } = await import("@/lib/accounts");
    const { POST: resetPOST } = await import("@/app/api/admin/staff/[id]/pin/route");
    const { GET: staffGET } = await import("@/app/api/admin/staff/route");
    const { GET: syncGET } = await import("@/app/api/admin/staff/pin-sync/route");
    await refreshPinOverrides(true);
    const login = await authPOST(new Request("http://x/api/auth", { method: "POST", headers: { "cf-connecting-ip": "5.5.5.5" }, body: JSON.stringify({ pin: "111111" }) }));
    expect(login.status).toBe(200);
    const samCookie = `${cookieName()}=${sessionCookie(accountById("sam-example")!)}`;
    expect(sessionFrom(samCookie)?.staffId).toBe("sam-example");
    const admin = { headers: { cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` } };
    let st = (await (await staffGET(new Request("http://x/api/admin/staff", admin))).json()) as { staff: { id: string; signedIn: boolean }[]; remindersOn: number; timesheetStaff: number };
    expect(st.staff.find((s) => s.id === "sam-example")!.signedIn).toBe(true);
    expect(st.timesheetStaff).toBe(3);
    // staff can't reset
    expect((await resetPOST(new Request("http://x", { method: "POST", headers: { cookie: samCookie } }), { params: Promise.resolve({ id: "alex-sample" }) })).status).toBe(403);
    nowMs += 60_000;
    const r = await resetPOST(new Request("http://x", { method: "POST", ...admin }), { params: Promise.resolve({ id: "sam-example" }) });
    const body = (await r.json()) as { pin: string; mobile: string; sms: string };
    expect(r.status).toBe(200);
    expect(body.pin).toMatch(/^\d{6}$/);
    expect(body.mobile).toBe("+61400000001");
    expect(body.sms).toBe(`Your Infinity App PIN is ${body.pin} – open https://infinity-testing-app.kieran-88b.workers.dev, add to Home Screen, sign in and tap Turn on reminders`);
    expect(JSON.stringify(core.pinOverrides())).not.toContain(body.pin);
    expect(forPin("111111")).toBeUndefined();
    expect(forPin(body.pin)?.id).toBe("sam-example");
    expect(sessionFrom(samCookie)).toBeNull();
    st = (await (await staffGET(new Request("http://x/api/admin/staff", admin))).json()) as typeof st;
    expect(st.staff.find((s) => s.id === "sam-example")!.signedIn).toBe(false);
    expect(core.auditFor("2000-01-01", "2100-01-01").some((a) => a.entity === "pin" && a.action === "reset")).toBe(true);
    // pin-sync gives ciphertext only (none without a sync key) and needs auth
    expect((await syncGET(new Request("http://x/api/admin/staff/pin-sync"))).status).toBe(401);
    expect(((await (await syncGET(new Request("http://x/api/admin/staff/pin-sync", admin))).json()) as { resets: unknown[] }).resets).toEqual([]);
    const { setPinOverrides } = await import("@/lib/accounts");
    setPinOverrides([]);
  });

  it("encrypts the new PIN for the box when a sync key is set", async () => {
    const { generateKeyPairSync, privateDecrypt, constants } = await import("crypto");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    process.env.PIN_SYNC_PUBLIC_KEY = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const { encryptForSync, maskMobile } = await import("@/lib/pins/sync");
    const c = (await encryptForSync({ pin: "123456" }))!;
    delete process.env.PIN_SYNC_PUBLIC_KEY;
    expect(c).not.toContain("123456");
    expect(JSON.parse(privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(c, "base64")).toString()).pin).toBe("123456");
    expect(maskMobile("0400 000 001")).toBe("04xx xxx 001");
  });
});

describe("ServiceM8 leave block ON (availability) against a mocked ServiceM8", () => {
  type Call = { method: string; url: string; body?: Record<string, unknown> };
  let calls: Call[];
  let records: Map<string, Record<string, unknown>>;
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    calls = [];
    records = new Map();
    process.env.SERVICEM8_API_KEY = "fake-key-for-test";
    process.env.SERVICEM8_API_BASE = "https://sm8.mock.invalid/api_1.0";
    process.env.LEAVE_SM8_BLOCK = "availability";
    process.env.STAFF_ACCOUNTS = JSON.stringify([
      { id: "sam-example", name: "Sam Example", role: "staff", timesheet: true, mobile: "", sm8Uuid: "11111111-1111-4111-8111-111111111111", pin: "111111" },
      { id: "kim-admin", name: "Kim Admin", role: "admin", timesheet: false, mobile: "", sm8Uuid: "", pin: "999999" },
    ]);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (!url.startsWith("https://sm8.mock.invalid/")) return new Response("{}", { status: 200 }); // push etc.
      const m = url.match(/availability\/([0-9a-f-]{36})\.json$/);
      if (m && method === "GET") return records.has(m[1]) ? Response.json(records.get(m[1])) : new Response("{}", { status: 404 });
      if (m && method === "POST") {
        records.set(m[1], { ...records.get(m[1]), ...body, active: String(body.active) });
        return Response.json({ errorCode: 0 });
      }
      if (url.endsWith("/availability.json") && method === "POST") {
        if (records.has(body.uuid)) return new Response("dup", { status: 400 });
        records.set(body.uuid, { ...body, active: String(body.active) });
        return new Response("{}", { status: 200, headers: { "x-record-uuid": body.uuid } });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.SERVICEM8_API_KEY;
    delete process.env.SERVICEM8_API_BASE;
    delete process.env.LEAVE_SM8_BLOCK;
  });
  const sm8 = () => calls.filter((c) => c.url.startsWith("https://sm8.mock.invalid/"));

  it("sick leave writes one staff-leave entry straight away in the same format as existing leave", async () => {
    const { leave } = await submitLeave(accountById("sam-example")!, { type: "sick", startDay: "2026-12-02", endDay: "2026-12-03" });
    expect(leave.sm8Status).toBe("blocked");
    const posts = sm8().filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe("https://sm8.mock.invalid/api_1.0/availability.json");
    expect(posts[0].body).toEqual({
      uuid: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      active: 1,
      regarding_object: "staff",
      regarding_object_uuid: "11111111-1111-4111-8111-111111111111",
      name: `Sick leave (Infinity App #${leave.id})`,
      availability_type: "staff-annual-leave",
      start_timestamp: "2026-12-02 00:00:00",
      end_timestamp: "2026-12-03 23:59:59",
    });
  });

  it("pending leave writes nothing; approval writes once; retries never duplicate", async () => {
    const { leave } = await submitLeave(accountById("sam-example")!, { type: "annual", startDay: "2026-12-14", endDay: "2026-12-18" });
    expect(sm8()).toHaveLength(0);
    const ok = await decide("Kim", leave.id, "approved");
    expect(ok.sm8Status).toBe("blocked");
    expect(records.size).toBe(1);
    const { resyncSm8 } = await import("@/lib/timesheets/flow");
    const n = sm8().length;
    await resyncSm8(leave.id); // already blocked: no ServiceM8 calls at all
    expect(sm8().length).toBe(n);
    // Even if our record of it were lost, the fixed uuid is found and not re-created
    core.setLeaveSm8(leave.id, "failed 500 after 0 of 1", { status: "failed", mode: "availability", writes: [], created: [] });
    await resyncSm8(leave.id);
    expect(records.size).toBe(1);
    expect(sm8().filter((c) => c.method === "POST" && c.url.endsWith("/availability.json"))).toHaveLength(1);
    expect(core.leave(leave.id)!.sm8Status).toBe("blocked");
  });

  it("declined leave writes nothing", async () => {
    const { leave } = await submitLeave(accountById("sam-example")!, { type: "unpaid", startDay: "2026-12-14", endDay: "2026-12-14" });
    await decide("Kim", leave.id, "declined", "Too busy");
    expect(sm8()).toHaveLength(0);
  });

  it("cancelling after approval sets the entry active:0 (and repeating is harmless)", async () => {
    const { leave } = await submitLeave(accountById("sam-example")!, { type: "sick", startDay: "2026-12-02", endDay: "2026-12-02", partDay: true, hours: 3 });
    const uuid = [...records.keys()][0];
    expect(records.get(uuid)).toMatchObject({ start_timestamp: "2026-12-02 07:00:00", end_timestamp: "2026-12-02 10:00:00" });
    const c = await cancel("Kim", true, leave.id, "came in after all");
    expect(c.sm8Status).toBe("cancelled: undone (1 set active:0)");
    expect(records.get(uuid)!.active).toBe("0");
    const last = sm8().at(-1)!;
    expect(last).toMatchObject({ method: "POST", url: `https://sm8.mock.invalid/api_1.0/availability/${uuid}.json`, body: { active: 0 } });
    const { resyncSm8 } = await import("@/lib/timesheets/flow");
    await resyncSm8(leave.id);
    expect(records.get(uuid)!.active).toBe("0");
    expect(records.size).toBe(1);
  });
});
