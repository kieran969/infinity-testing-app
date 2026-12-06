import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountById } from "@/lib/accounts";
import { cookieName, sessionCookie } from "@/lib/auth";
import { buildBrief, exportForJob, jobApproval } from "@/lib/site/brief";
import { SiteCore } from "@/lib/site/core";
import { jobContext } from "@/lib/site/fault-ai";
import { emailText, findPrelim, isPrelimName, parsePrelim, siteIds } from "@/lib/site/prelim";
import { useLocalSite } from "@/lib/site/store";
import { NO_PRELIM_TEXT } from "@/lib/site/types";
import { StockCore } from "@/lib/stock/core";
import { useLocalStock } from "@/lib/stock/store";
import type { SqlLike } from "@/lib/timesheets/core";
import { GET as siteGET, POST as sitePOST } from "@/app/api/site/route";
import { POST as adminPOST } from "@/app/api/admin/site/route";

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

let core: SiteCore;
beforeEach(() => {
  core = new SiteCore(sqlite(), () => new Date(Date.parse("2026-12-07T01:00:00Z")));
  useLocalSite(core);
  useLocalStock(new StockCore(sqlite()));
});
afterEach(() => {
  useLocalSite(null);
  useLocalStock(null);
});

// Synthetic approval letter (made-up reference and numbers).
const LETTER = `Western Power
Embedded Generation - Preliminary Approval
Application reference: EG-2099-000123
Date issued: 3 March 2099
NMI: 8002000001
Meter No: 7700001234
Approved inverter capacity: 9.9 kW
Battery storage 13.5 kWh
Three phase supply
Approved export capacity: 3 kW per phase
The site must support remote management (emergency backstop).`;

describe("prelim approval → export limit", () => {
  it("parses a synthetic approval letter", () => {
    const p = parsePrelim(LETTER);
    expect(p).toMatchObject({ exportKw: 3, zeroExport: false, inverterKw: 9.9, batteryKwh: 13.5, phases: "Three phase", ref: "EG-2099-000123", date: "3 March 2099" });
    expect(p.conditions).toEqual(["Emergency backstop (remote disconnect) required", "Remote management required"]);
    expect(parsePrelim("Synergy approval: zero export applies.").zeroExport).toBe(true);
    expect(parsePrelim("Synergy approval: zero export applies.").exportKw).toBe(0);
    expect(isPrelimName("Western Power Prelim.pdf")).toBe(true);
    expect(isPrelimName("EG approval.jpg")).toBe(true);
    expect(isPrelimName("Signed Proposal.pdf")).toBe(false);
    expect(isPrelimName("roof-photo.jpg")).toBe(false);
    expect(emailText(new TextEncoder().encode("Subject: Preliminary approval=\r\n\r\n<p>Export limit: 5 kW</p><p>Western Power</p>"))).toMatch(/Export limit: 5 kW/);
  });

  it("flags installed capacity that differs from the approval; none found → 1.5 kW default wording", () => {
    const docs = [{ text: LETTER, source: "approval: a.pdf", kind: "prelim" as const }];
    const p = findPrelim(docs, [], [{ text: "Inverter: Brand X 10.0 kW\nBattery: 13.5 kWh", source: "proposal: Signed Proposal.pdf" }])!;
    expect(p.found).toBe(true);
    expect(p.mismatches).toEqual(["Inverter: approval says 9.9 kW but the proposal: Signed Proposal.pdf says 10 kW."]);
    expect(findPrelim([], [{ text: "Install 6.6 kW solar. Export limit 5 kW.", source: "job description" }], [])).toBeNull();
    expect(exportForJob(null)).toEqual({ kw: 1.5, zero: false, fromApproval: false, text: NO_PRELIM_TEXT });
    expect(NO_PRELIM_TEXT).toBe("No prelim approval found on this job. Don't set export above the 1.5 kW fixed default; check with the office before commissioning.");
    expect(exportForJob(p)).toMatchObject({ kw: 3, fromApproval: true });
  });
});

describe("real-format approval (synthetic values)", () => {
  it("reads the Western Power email layout, wrapped across lines like a PDF print", () => {
    const t = `Subject: | Embedded Generation Application: Preliminary Approval - EG-2099000000123
EGA tracking code: EG-2099000000123
Approval expires on: | 01/02/2100
Energy Source: PV kW 13.200
Emergency solar management solution: None
Total inverter kVA: 10.000
New : Brand : MODEL-10K : 10.000kVA : 3ph :
Multiple Mode Inverter - PV and Battery : Quantity 1
New : Brand : BAT-5 : external : 5.120kWh : Quantity 2
System is always to be configured to limit total export to maximum 3.0 kW.
During installation and commissioning, installers must set the inverter energy system to a
locally applied export limit of 1.5 kW. Do not configure the inverter with the Approved
Export Limit (AEL) or any interim export value at this stage.`;
    const p = parsePrelim(t);
    expect(p).toMatchObject({ exportKw: 1.5, installExportKw: 1.5, approvedExportKw: 3, inverterKw: 10, pvKw: 13.2, batteryKwh: 10.24, phases: "Three phase", ref: "EG-2099000000123", expires: "01/02/2100" });
    expect(p.conditions).toEqual(["No emergency solar management"]);
    expect(isPrelimName("Synergy bill - 2099.pdf")).toBe(false);
    expect(isPrelimName("Prelim 2099.pdf")).toBe(true);
  });
});

describe("NMI and meter number", () => {
  it("takes them from every source in trust order, checks format/checksum, and warns on disagreement or missing", () => {
    const ok = siteIds([{ text: "NMI: 80012345672\nMeter No: 0512345678", source: "approval" }, { text: "NMI 8001234567", source: "job description" }], null);
    expect(ok.nmi).toMatchObject({ value: "80012345672", source: "approval" });
    expect(ok.nmiProblem).toBeNull();
    expect(ok.warnings).toEqual([]); // 10-char and 11-char forms of the same NMI agree
    const bad = siteIds([{ text: "NMI: 80012345679", source: "job description" }, { text: "NMI: 8002999999", source: "proposal" }], null);
    expect(bad.nmiProblem).toMatch(/check digit does not match/);
    expect(bad.warnings.join(" ")).toMatch(/NMI differs between sources/);
    expect(bad.warnings.join(" ")).toMatch(/No meter number found/);
    expect(siteIds([{ text: "NMI: 7101234567", source: "job description" }], null).nmiProblem).toMatch(/WA \(Western Power\) NMIs start 8001 or 8002/);
    const none = siteIds([{ text: "Install solar", source: "job description" }], null);
    expect(none.nmi).toBeNull();
    expect(none.warnings[0]).toMatch(/No NMI found/);
    // meter confirmed on site wins, and a different number elsewhere is flagged
    const conf = siteIds([{ text: "Meter No: 0512345678", source: "job description" }], { meter: "0512345999", nmi: "", photoId: null, by: "x", at: "", writeback: "" });
    expect(conf.meter).toMatchObject({ value: "0512345999", source: "confirmed on site" });
    expect(conf.warnings.join(" ")).toMatch(/Meter number differs/);
    // "meter box" wording isn't a meter number
    expect(siteIds([{ text: "Meter box 2019 replacement needed", source: "job note" }], null).meter).toBeNull();
  });

  it("custom fields count as a source", () => {
    const job = { uuid: "j", jobNumber: "1", status: "", address: "", description: "Solar", companyName: "", customFields: { customfield_nmi: "8001234567", customfield_meter_number: "0599999999" } };
    const a = jobApproval({ job, notes: [], docs: [], confirmed: null });
    expect(a.siteIds.nmi).toMatchObject({ value: "8001234567", source: "ServiceM8 custom fields" });
    expect(a.siteIds.meter).toMatchObject({ value: "0599999999", source: "ServiceM8 custom fields" });
    expect(a.prelim).toBeNull();
  });
});

describe("job brief (synthetic mock jobs)", () => {
  it("job with a Western Power approval PDF + bill + signed proposal: 1.5 kW at installation, AEL 5 kW later, NMI/meter from the bill", async () => {
    const b = (await buildBrief("job-10482"))!;
    expect(b.prelim).toMatchObject({ found: true, exportKw: 1.5, installExportKw: 1.5, approvedExportKw: 5, ref: "EG-2026000104821", date: "12 November 2026", expires: "12/05/2027", phases: "Single phase", inverterKw: 6, pvKw: 6.6, batteryKwh: 10.24, mismatches: [] });
    expect(b.prelim!.source).toBe("approval: Western Power Preliminary Approval EG.pdf");
    expect(b.prelim!.conditions).toEqual(["Emergency solar management: Cloud (register it in the authorised agent's system)", "Battery backup of consumer load: Partial"]);
    expect(b.exportForJob).toMatchObject({ kw: 1.5, fromApproval: true });
    expect(b.exportForJob.text).toMatch(/approved max 5 kW is enabled later by Western Power, don't set it now/);
    expect(b.siteIds.nmi).toMatchObject({ value: "80012345672", source: "bill: Synergy bill.pdf" });
    expect(b.siteIds.nmiAll.map((x) => x.source).slice(0, 3)).toEqual(["bill: Synergy bill.pdf", "proposal: Signed Proposal.pdf", "job description"]);
    expect(b.siteIds.meter?.value).toBe("0512345678");
    expect(b.siteIds.warnings).toEqual([]);
    expect(Object.keys(core.getDocReads(["att-prelim", "att-proposal", "att-bill"]))).toEqual(["att-prelim", "att-proposal", "att-bill"]);
    const ctx = jobContext(b, { jobNumber: "10482", address: "" });
    expect(ctx).toMatch(/EXPORT LIMIT FOR THIS JOB: 1.5 kW \(Western Power\/Synergy preliminary approval ref EG-2026000104821/);
    expect(ctx).toMatch(/AEL\) 5 kW is enabled later/);
  });

  it("approval email with a different inverter size and NMI → mismatch + disagreement warnings", async () => {
    const b = (await buildBrief("job-10502"))!;
    expect(b.prelim).toMatchObject({ exportKw: 1.5, inverterKw: 10, ref: "DER-889102" });
    expect(b.prelim!.mismatches[0]).toMatch(/approval says 10 kW but the job description says 11 kW/);
    expect(b.prelim!.conditions).toEqual(["Emergency backstop (remote disconnect) required", "Remote management required"]);
    expect(b.siteIds.warnings.join(" ")).toMatch(/NMI differs between sources: 8001555098 \(approval: Synergy DER approval email.eml\) vs 8001555099 \(job description\)/);
  });

  it("no approval → 1.5 kW default + warning; meter missing; tech confirms the meter on site (stored, write-back via the switch)", async () => {
    const b = (await buildBrief("job-10490"))!;
    expect(b.prelim).toBeNull();
    expect(b.exportForJob).toEqual({ kw: 1.5, zero: false, fromApproval: false, text: NO_PRELIM_TEXT });
    expect(b.siteIds.nmi?.value).toBe("8001999888");
    expect(b.siteIds.warnings.join(" ")).toMatch(/No meter number found/);
    const tech = { cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` };
    const post = (body: unknown) => sitePOST(new Request("http://x/api/site", { method: "POST", headers: { ...tech, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    expect((await post({ op: "meter-confirm", jobUuid: "job-10490", jobNumber: "10490", meter: "12" })).status).toBe(422);
    const r = await (await post({ op: "meter-confirm", jobUuid: "job-10490", jobNumber: "10490", meter: "05 1199 2288", clientId: "m1" })).json();
    expect(r.confirm).toMatchObject({ meter: "0511992288", by: "sam-example" });
    expect(r.writeback).toBe("mock"); // tests have no ServiceM8 key; live = dry run unless the office switch is on
    expect((await (await post({ op: "meter-confirm", jobUuid: "job-10490", jobNumber: "10490", meter: "0511992288", clientId: "m1" })).json()).duplicate).toBe(true);
    const g = await (await siteGET(new Request("http://x/api/site?op=brief&job=job-10490", { headers: tech }))).json();
    expect(g.brief.siteIds.meter).toMatchObject({ value: "0511992288", source: "confirmed on site" });
    expect(g.brief.siteIds.warnings.join(" ")).not.toMatch(/No meter number/);
    expect(g.officePhone).toBe("");
    // meter photo read: no AI in tests → asks to type it
    expect(await (await post({ op: "meter-read", photo: { mime: "image/jpeg", base64: "AAAA" } })).json()).toMatchObject({ meter: "", note: /Type the number/ });
  });

  it("office phone setting for tap-to-call; the demo placeholder number is refused", async () => {
    const admin = { cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` };
    const save = (officePhone: string) => adminPOST(new Request("http://x/api/admin/site", { method: "POST", headers: { ...admin, "Content-Type": "application/json" }, body: JSON.stringify({ op: "settings", officePhone }) }));
    expect((await save("0400 000 000")).status).toBe(422);
    expect((await save("08 6000 0000")).status).toBe(200);
    expect(core.getSettings().officePhone).toBe("08 6000 0000");
  });
});
