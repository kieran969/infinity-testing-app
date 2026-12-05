import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compact, searchJobs, stripJobPrefix, toIndexedJob, type IndexedJob } from "@/lib/servicem8/search";
import { resetJobIndex, searchAllJobs } from "@/lib/servicem8/client";

// Fictional rows shaped like ServiceM8 job.json.
const rows = [
  { uuid: "u-4324", generated_job_id: "4324", status: "Completed", active: 1, job_address: "15 Example Elbow\nBaldivis WA 6171", purchase_order_number: "", job_description: "Battery install", company_uuid: "c1", date: "2026-10-28 00:00:00" },
  { uuid: "u-2679", generated_job_id: "2679", status: "Unsuccessful", active: 1, job_address: "35 Sample Loop\nWilletton WA 6155", purchase_order_number: "BR1121", job_description: "Refers to old job 4324", company_uuid: "c2", date: "2025-10-10 00:00:00" },
  { uuid: "u-4403", generated_job_id: "4403", status: "Work Order", active: 1, job_address: "2/4 Test Street\nWaroona WA 6215", purchase_order_number: "JOB-0868199", job_description: "Loc8 call-out", company_uuid: "c3", date: "2026-11-19 00:00:00" },
  { uuid: "u-4379", generated_job_id: "4379", status: "Work Order", active: 1, job_address: "9 Demo Road\nPerth WA 6000", purchase_order_number: "32582-Q1-W1", job_description: "", company_uuid: "c3", date: "2026-11-10 00:00:00" },
  { uuid: "u-12", generated_job_id: "12", status: "Completed", active: 1, job_address: "1 First Street\nApplecross WA 6153", purchase_order_number: "", job_description: "Early job", company_uuid: "c1", date: "2019-03-01 00:00:00" },
  { uuid: "u-quote", generated_job_id: "4450", status: "Quote", active: 1, job_address: "7 Quote Way\nBaldivis WA 6171", purchase_order_number: "", job_description: "", company_uuid: "c2", date: "2026-12-01 00:00:00" },
  { uuid: "u-del", generated_job_id: "4000", status: "Work Order", active: 0, job_address: "8 Gone Street\nBaldivis WA 6171", purchase_order_number: "", job_description: "", company_uuid: "c1", date: "2026-12-02 00:00:00" },
];
const companies = [
  { uuid: "c1", name: "Fictional Homes Pty Ltd" },
  { uuid: "c2", name: "Sample Family" },
  { uuid: "c3", name: "Programmed Facility Management" },
];
const names = new Map(companies.map((c) => [c.uuid, c.name]));
const index: IndexedJob[] = rows.map((r) => toIndexedJob(r, names.get(r.company_uuid)));
const numbers = (q: string) => searchJobs(index, q).jobs.map((j) => j.jobNumber);

describe("job search helpers", () => {
  it("normalises numbers and prefixes", () => {
    expect(compact("JOB-0868199")).toBe("job0868199");
    expect(stripJobPrefix("#4324")).toBe("4324");
    expect(stripJobPrefix("Job 4324")).toBe("4324");
    expect(stripJobPrefix("job no. 4324")).toBe("4324");
    expect(stripJobPrefix("WO: 32582")).toBe("32582");
    expect(stripJobPrefix("Baldivis")).toBe("Baldivis");
  });
});

describe("searchJobs", () => {
  it("finds a completed job by its job number first, then description mentions", () => {
    expect(numbers("4324")).toEqual(["4324", "2679"]);
    expect(numbers("#4324")[0]).toBe("4324");
    expect(numbers("job 4324")[0]).toBe("4324");
  });

  it("finds old jobs", () => {
    expect(numbers("12")[0]).toBe("12");
  });

  it("finds work order / PO numbers, whole or partial, any case", () => {
    expect(numbers("JOB-0868199")).toEqual(["4403"]);
    expect(numbers("job-0868199")).toEqual(["4403"]);
    expect(numbers("0868199")).toEqual(["4403"]);
    expect(numbers("32582")).toEqual(["4379"]);
    expect(numbers("br1121")).toEqual(["2679"]);
  });

  it("finds by client name and address, across statuses, recent first, deleted last", () => {
    expect(numbers("programmed")).toEqual(["4403", "4379"]);
    expect(numbers("  sample   family ")).toEqual(["4450", "2679"]);
    expect(numbers("baldivis")).toEqual(["4450", "4324", "4000"]);
    expect(numbers("example elbow")).toEqual(["4324"]);
  });

  it("returns nothing for unknown text", () => {
    expect(searchJobs(index, "zzzz-nope").jobs).toEqual([]);
  });

  it("lists active work orders, newest first, when the query is empty", () => {
    const res = searchJobs(index, "");
    expect(res.jobs.map((j) => j.jobNumber)).toEqual(["4403", "4379"]);
    expect(res.total).toBe(2);
  });

  it("caps the list but reports the full total", () => {
    const res = searchJobs(index, "wa", 2);
    expect(res.jobs).toHaveLength(2);
    expect(res.total).toBe(rows.length);
  });

  it("carries the PO number for the result card", () => {
    expect(searchJobs(index, "4403").jobs[0].purchaseOrder).toBe("JOB-0868199");
  });
});

describe("searchAllJobs against ServiceM8 (fetch stubbed)", () => {
  const calls: string[] = [];
  beforeEach(() => {
    process.env.SERVICEM8_API_KEY = "test-key";
    resetJobIndex();
    calls.length = 0;
  });
  afterEach(() => {
    delete process.env.SERVICEM8_API_KEY;
    vi.unstubAllGlobals();
    resetJobIndex();
  });

  function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  }

  it("pages every job with the cursor, adds client names, and caches the index", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes("company.json")) return json(companies);
        if (url.includes("cursor=-1")) return json(rows.slice(0, 4), 200, { "x-next-cursor": "page2" });
        if (url.includes("cursor=page2")) return json(rows.slice(4));
        return json([], 404);
      }),
    );
    const first = await searchAllJobs("4324");
    expect(first.jobs[0].jobNumber).toBe("4324");
    expect(first.jobs[0].companyName).toBe("Fictional Homes Pty Ltd");
    const callsAfterFirst = calls.length;
    expect(callsAfterFirst).toBe(3); // two job pages + one company list, never one call per job
    const second = await searchAllJobs("programmed");
    expect(second.jobs.map((j) => j.jobNumber)).toEqual(["4403", "4379"]);
    expect(calls.length).toBe(callsAfterFirst);
  });

  it("falls back to exact job / PO lookups when ServiceM8 rate-limits the full list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes("cursor=")) return json({ errorCode: 429 }, 429);
        if (decodeURIComponent(url).includes("generated_job_id eq '4324'")) return json([rows[0]]);
        return json([]);
      }),
    );
    const res = await searchAllJobs("#4324");
    expect(res.jobs.map((j) => j.jobNumber)).toEqual(["4324"]);
    expect(res.warning).toMatch(/exact/i);
  });

  it("reports a clear error instead of an empty list when ServiceM8 is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "down" }, 500)));
    await expect(searchAllJobs("baldivis")).rejects.toThrow(/ServiceM8/);
  });
});
