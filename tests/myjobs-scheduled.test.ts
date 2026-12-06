import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { myJobs, myJobUuids, pickActivities } from "@/lib/site/myjobs";
import { freshMyJobs, MY_JOBS_RULE, NOT_LINKED, SHARED_OFFICE } from "@/lib/site/myjobs-rule";
import { checkLinks } from "@/lib/site/staff-links";
import { staffGet } from "@/lib/site/api";
import type { Session } from "@/lib/auth";

const realFetch = global.fetch;
const example = readFileSync("config/staff-accounts.example.json", "utf8");
// Sunday 6 Dec 2026, 12:00 Perth
const NOW = new Date("2026-12-06T04:00:00Z");
const SAM = "mock-staff-sam";

const act = (job: string, start: string, end: string, more: Record<string, unknown> = {}) => ({ uuid: `a-${job}-${start}`, staff_uuid: SAM, job_uuid: job, active: "1", activity_was_scheduled: "1", start_date: start, end_date: end, ...more });
const ROWS = [
  act("j-today", "2026-12-06 07:30:00", "2026-12-06 15:30:00"),
  act("j-multi", "2026-12-04 08:00:00", "2026-12-08 16:00:00"), // started Friday, still on today
  act("j-done", "2026-12-06 06:30:00", "2026-12-06 07:15:00"), // completed job, today
  act("j-ended", "2026-12-06 08:00:00", "2026-12-06 09:00:00"), // work order, slot already over today
  act("j-tomorrow", "2026-12-07 08:00:00", "2026-12-07 12:00:00"),
  act("j-past", "2026-12-03 08:00:00", "2026-12-03 12:00:00"),
  act("j-unsched", "2026-12-06 10:00:00", "2026-12-06 11:00:00", { activity_was_scheduled: "0" }),
  act("j-inactive", "2026-12-07 10:00:00", "2026-12-07 11:00:00", { active: "0" }),
  act("j-other", "2026-12-06 10:00:00", "2026-12-06 11:00:00", { staff_uuid: "someone-else" }),
  act("j-leave", "2026-12-07 07:00:00", "2026-12-07 15:00:00"),
  act("j-completed-later", "2026-12-08 07:00:00", "2026-12-08 15:00:00"),
  act("j-unsuccessful", "2026-12-09 07:00:00", "2026-12-09 15:00:00"),
  act("j-quote", "2026-12-09 07:00:00", "2026-12-09 15:00:00"),
  act("j-deleted", "2026-12-09 07:00:00", "2026-12-09 15:00:00"),
  act("j-far", "2026-12-20 07:00:00", "2026-12-20 15:00:00"),
  act("j-tomorrow", "2026-12-10 08:00:00", "2026-12-10 12:00:00"), // second visit: keep the earliest
];
const STATUS: Record<string, [string, string]> = { "j-done": ["Completed", "1"], "j-completed-later": ["Completed", "1"], "j-unsuccessful": ["Unsuccessful", "1"], "j-quote": ["Quote", "1"], "j-deleted": ["Work Order", "0"] };

function live(opts: { fail?: boolean } = {}) {
  process.env.SERVICEM8_API_KEY = "test-key";
  process.env.STAFF_ACCOUNTS = example;
  process.env.LEAVE_SM8_JOB_UUID = "j-leave";
  const urls: string[] = [];
  global.fetch = vi.fn(async (u: string | URL) => {
    const url = decodeURIComponent(String(u));
    urls.push(url);
    if (url.includes("jobactivity.json")) return opts.fail ? new Response("down", { status: 503 }) : Response.json(ROWS);
    const m = url.match(/job\/(.+)\.json/);
    if (m) {
      const [status, active] = STATUS[m[1]] || ["Work Order", "1"];
      return Response.json({ uuid: m[1], generated_job_id: m[1].toUpperCase(), status, active, job_address: "1 Sample St", job_description: "Sample" });
    }
    return Response.json([]);
  }) as typeof fetch;
  return urls;
}

beforeEach(() => vi.useRealTimers());
afterEach(() => {
  global.fetch = realFetch;
  delete process.env.SERVICEM8_API_KEY;
  delete process.env.STAFF_ACCOUNTS;
  delete process.env.LEAVE_SM8_JOB_UUID;
});

describe("My jobs = only what ServiceM8 has scheduled to me, today + upcoming", () => {
  it("filters jobactivity by staff, active, scheduled and END date overlap (not start_date > today)", async () => {
    const urls = live();
    await myJobs("sam-example", NOW);
    const q = urls.find((u) => u.includes("jobactivity.json"))!;
    expect(q).toContain(`staff_uuid eq '${SAM}'`);
    expect(q).toContain("active eq 1");
    expect(q).toContain("activity_was_scheduled eq 1");
    expect(q).toContain("end_date gt '2026-12-06 00:00:00'");
    expect(q).toContain("start_date lt '2026-12-14 00:00:00'");
    expect(q).not.toMatch(/start_date gt/);
  });

  it("today (multi-day carried in, finished ones last and marked done), then upcoming; never past, unscheduled, other staff, leave, quote, unsuccessful or deleted", async () => {
    live();
    const r = await myJobs("sam-example", NOW);
    expect(r).toMatchObject({ rule: MY_JOBS_RULE, linked: true, from: "2026-12-06", to: "2026-12-13" });
    expect(r.jobs.map((j) => [j.uuid, j.day, j.done])).toEqual([
      ["j-multi", "2026-12-06", false],
      ["j-today", "2026-12-06", false],
      ["j-done", "2026-12-06", true],
      ["j-ended", "2026-12-06", true],
      ["j-tomorrow", "2026-12-07", false],
    ]);
    expect(r.jobs.every((j) => j.day >= "2026-12-06")).toBe(true);
    expect(r.jobs.find((j) => j.uuid === "j-multi")!.start).toBe("2026-12-04 08:00:00");
  });

  it("pickActivities alone: overlap, one row per job (earliest), window end respected", () => {
    const a = pickActivities(ROWS, SAM, "2026-12-06", "2026-12-13");
    expect(a.map((x) => x.uuid)).not.toContain("j-far");
    expect(a.filter((x) => x.uuid === "j-tomorrow")).toEqual([{ uuid: "j-tomorrow", start: "2026-12-07 08:00:00", end: "2026-12-07 12:00:00", day: "2026-12-07" }]);
  });

  it("not linked → no jobs and the 'ask the office' flag; a failed call → an error, never other jobs", async () => {
    live();
    process.env.STAFF_ACCOUNTS = JSON.stringify(JSON.parse(example).map((a: { id: string }) => (a.id === "jo-tester" ? { ...a, sm8Uuid: "" } : a)));
    expect(await myJobs("jo-tester", NOW)).toMatchObject({ linked: false, jobs: [] });
    expect(await myJobs("office", NOW)).toMatchObject({ linked: false, jobs: [] });
    expect(NOT_LINKED).toMatch(/not linked to a ServiceM8 staff member, ask the office/);
    live({ fail: true });
    const r = await myJobs("sam-example", NOW);
    expect(r.linked).toBe(true);
    expect(r.jobs).toEqual([]);
    expect(r.error).toMatch(/Couldn't load your scheduled jobs/);
  });

  it("an office user who also installs sees their own scheduled jobs", async () => {
    live();
    const rows = [act("j-kim", "2026-12-07 07:00:00", "2026-12-07 11:00:00", { staff_uuid: "mock-staff-kim" })];
    global.fetch = vi.fn(async (u: string | URL) => (String(u).includes("jobactivity") ? Response.json(rows) : Response.json({ uuid: "j-kim", generated_job_id: "K1", status: "Work Order", active: "1" }))) as typeof fetch;
    expect((await myJobs("kim-admin", NOW)).jobs.map((j) => j.uuid)).toEqual(["j-kim"]);
  });

  it("the my-jobs API op returns only the scheduled list (and the rule) — no open work orders", async () => {
    live();
    const r = (await staffGet({ staffId: "sam-example", role: "staff" } as unknown as Session, "my-jobs", new URLSearchParams())) as { jobs: { uuid: string }[]; rule: string; staffId: string };
    expect(r.rule).toBe(MY_JOBS_RULE);
    expect(r.staffId).toBe("sam-example");
    expect(r.jobs.map((j) => j.uuid)).toEqual(["j-multi", "j-today", "j-done", "j-ended", "j-tomorrow"]);
  });

  it("mock mode demo: today + upcoming only, multi-day included, past/unscheduled/other staff out", async () => {
    const r = await myJobs("sam-example");
    const nums = r.jobs.map((j) => j.jobNumber);
    expect(nums).toEqual(expect.arrayContaining(["10502", "10482", "10475", "10490", "10530"]));
    expect(nums).not.toContain("10520"); // two days ago
    expect(nums).not.toContain("10468"); // unsuccessful
    expect(nums).not.toContain("10511"); // unscheduled today / inactive later
    expect(r.jobs.find((j) => j.jobNumber === "10475")!.done).toBe(true);
    expect((await myJobs("alex-sample")).jobs.map((j) => j.jobNumber)).toEqual(["10520"]);
    expect((await myJobUuids("jo-tester")).length).toBe(0);
  });
});

describe("shared office login vs personal login", () => {
  const office = { staffId: "office", name: "Office (shared PIN)", role: "admin" } as unknown as Session;
  it("shared office login: flagged shared + not linked, gets the staff picker, and can view one staff member's scheduled jobs", async () => {
    live();
    const r = (await staffGet(office, "my-jobs", new URLSearchParams())) as { linked: boolean; shared: boolean; jobs: unknown[]; staff: { id: string; self: boolean }[] };
    expect(r).toMatchObject({ linked: false, shared: true, jobs: [] });
    expect(r.staff.map((x) => x.id)).toEqual(["sam-example", "alex-sample", "jo-tester", "kim-admin"]);
    const v = (await staffGet(office, "my-jobs", new URLSearchParams("for=sam-example"))) as { linked: boolean; viewingFor: { id: string }; jobs: { uuid: string }[] };
    expect(v.viewingFor.id).toBe("sam-example");
    expect(v.jobs.map((j) => j.uuid)).toEqual(["j-multi", "j-today", "j-done", "j-ended", "j-tomorrow"]);
    await expect(staffGet(office, "my-jobs", new URLSearchParams("for=nobody"))).rejects.toThrow(/Unknown staff/);
  });
  it("a personal admin login is linked (its own jobs), not 'shared'; a tech can't use ?for= to see someone else's", async () => {
    live();
    const kim = (await staffGet({ staffId: "kim-admin", name: "Kim Admin", role: "admin" } as unknown as Session, "my-jobs", new URLSearchParams())) as { linked: boolean; shared: boolean; staff: { id: string; self: boolean }[] };
    expect(kim).toMatchObject({ linked: true, shared: false });
    expect(kim.staff.find((x) => x.self)!.id).toBe("kim-admin");
    const tech = (await staffGet({ staffId: "alex-sample", name: "Alex Sample", role: "staff" } as unknown as Session, "my-jobs", new URLSearchParams("for=sam-example"))) as { viewingFor?: unknown; staff?: unknown; jobs: { uuid: string }[] };
    expect(tech.viewingFor).toBeUndefined();
    expect(tech.staff).toBeUndefined();
    expect(tech.jobs).toEqual([]); // alex has nothing in the fixture: sam's jobs are NOT returned
  });
  it("the page shows the shared-login message with a sign-out/switch button", () => {
    const page = readFileSync("app/jobs/page.tsx", "utf8");
    expect(page).toContain("SHARED_OFFICE");
    expect(page).toContain("switch-to-my-pin");
    expect(SHARED_OFFICE).toBe("You're signed in with the shared office login. Sign in with your own PIN to see your jobs.");
  });
});

describe("cached / offline copies", () => {
  it("an old-rule copy is dropped and past days are filtered on the phone", () => {
    expect(freshMyJobs({ jobs: [{ uuid: "x", jobNumber: "1", address: "" }] })).toBeNull(); // pre-v22 cache: no rule
    const d = freshMyJobs({ rule: MY_JOBS_RULE, jobs: [{ uuid: "a", jobNumber: "1", address: "", day: "2026-12-05" }, { uuid: "b", jobNumber: "2", address: "", day: "2026-12-06" }, { uuid: "c", jobNumber: "3", address: "", day: "2026-12-07" }] }, NOW)!;
    expect(d.jobs.map((j) => [j.uuid, j.today])).toEqual([["b", true], ["c", false]]);
  });

  it("the service worker drops the saved my-jobs response on update", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).toMatch(/caches\.open\(DATA\)[\s\S]*op=my-jobs[\s\S]*data\.delete/);
  });

  it("the jobs page no longer lists open work orders under My jobs; 'Find any job' is separate and search-only", () => {
    const page = readFileSync("app/jobs/page.tsx", "utf8");
    expect(page).toContain("Find any job");
    expect(page).toContain("not just yours");
    expect(page).toContain("NOT_LINKED");
    expect(page).not.toMatch(/first\.current = false;\s*load\(""\)/);
    expect(page).not.toContain("Pick a job");
  });
});

describe("staff ↔ ServiceM8 link check (read-only)", () => {
  it("classifies links without needing names in the output", () => {
    const staff = [
      { uuid: "s1", first: "Sam", last: "Example", active: "1" },
      { uuid: "s2", first: "Al", last: "Sample", active: "1" },
      { uuid: "s3", first: "Jo", last: "Tester", active: "0" },
      { uuid: "s4", first: "Pat", last: "Other", active: "1" },
      { uuid: "s5", first: "Kim", last: "Admin", active: "1" },
    ];
    const r = checkLinks(
      [
        { id: "a", name: "Sam Example", role: "staff", sm8Uuid: "s1" },
        { id: "b", name: "Alex Sample", role: "staff", sm8Uuid: "s2" },
        { id: "c", name: "Jo Tester", role: "staff", sm8Uuid: "s3" },
        { id: "d", name: "Kim Admin", role: "admin", sm8Uuid: "s4" },
        { id: "e", name: "Lee New", role: "staff", sm8Uuid: "" },
        { id: "f", name: "Ghost", role: "staff", sm8Uuid: "zz" },
        { id: "office", name: "Office (shared PIN)", role: "admin", sm8Uuid: "" },
      ],
      staff,
    );
    expect(r.map((x) => x.status)).toEqual(["ok", "ok-short-name", "inactive", "matches-someone-else", "no-link", "not-found", "shared-account"]);
    expect(JSON.stringify(r)).not.toMatch(/\b(Sam|Alex|Kim)\b/);
  });
});
