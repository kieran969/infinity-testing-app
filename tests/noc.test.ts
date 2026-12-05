import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { nocEsc } from "@/config/forms/noc-esc";
import { buildEnoticePack, nocNote } from "@/lib/forms/enotice";
import { splitAddress } from "@/lib/forms/enotice-map";
import { applyFormDemoFill } from "@/lib/forms/demo";
import { startValues } from "@/lib/forms/runtime";
import { renderEscDraft, renderLodgementPack } from "@/lib/pdf/noc";
import { getForm } from "@/lib/sheets/load";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import { SAMPLE_DESCRIPTION } from "@/lib/servicem8/mock-data";
import { exampleRoster } from "@/lib/staff";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";

const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const job = {
  uuid: "job-10482",
  jobNumber: "10482",
  address: "14 Banksia Court\nScarborough WA 6019",
  companyName: "Sample: Coastal Homes",
  description: `${SAMPLE_DESCRIPTION}\nRRN: 123456789012`,
  contact: { name: "Sam Sample", phone: "0400 000 000", email: "sam.sample@example.com" },
};
const test: Record<string, FieldValue> = {
  panelQty: { value: "15" },
  panelWp: { value: "440" },
  panelMake: { value: "Jinko" },
  inverterMake: { value: "Fronius" },
  inverterModel: { value: "Primo GEN24 6.0 Plus" },
  inverterSerial: { value: "INV-TEST-001" },
  inverterKw: { value: "6.0" },
  inverterPhases: { value: "1" },
  batteryMake: { value: "BYD" },
  batteryModel: { value: "HVS 10.2" },
  batterySerial: { value: "BAT-TEST-001" },
  batteryKwh: { value: "10.24" },
  backupCircuits: { value: "fridge, lighting" },
  testedAt: { value: "2026-12-04T10:30" },
  installerName: { value: exampleRoster[0].name },
  installerLicence: { value: exampleRoster[0].licence },
};

function start(): SheetDraft {
  const form = getForm("noc-esc")!;
  return {
    jobId: job.uuid,
    templateId: "noc-esc",
    values: startValues(form, job, {}, new Date(2026, 11, 5, 9, 0), { label: "From the saved Solar Test & Report on this phone", values: test }),
    plates: {},
    signage: {},
    updatedAt: "",
  };
}

describe("NOC & ESC form", () => {
  it("splits WA addresses into eNotice location fields", () => {
    expect(splitAddress("14 Banksia Court\nScarborough WA 6019")).toEqual({ streetNumber: "14", street: "Banksia Court", suburb: "Scarborough", postcode: "6019" });
    expect(splitAddress("U 5 21 Emplacement Crescent, Hamilton Hill WA 6163")).toMatchObject({ unit: "5", streetNumber: "21", street: "Emplacement Crescent", suburb: "Hamilton Hill" });
    expect(splitAddress("Lot 12 Smith Road, Baldivis WA 6171")).toMatchObject({ lot: "12", street: "Smith Road" });
  });

  it("prefills from the job description, contact, company and test report with provenance", () => {
    const v = start().values;
    expect(v.nmi.value).toBe("80012345672");
    expect(v.nmi.source?.label).toBe("From job description");
    expect(v.meterNumber.value).toBe("0512345678");
    expect(v.meterNumber.source?.label).toBe("From job description");
    expect(v.customerRef.value).toBe("123456789012");
    expect(v.networkOperator.value).toBe("Western Power");
    expect(v.contractorLicence.value).toBe("EC15355");
    expect(v.contractorLicence.source?.label).toBe("Company details");
    expect(v.pnStatus.source?.label).toBe("Usual answer, check it");
    expect(v.pnStatus.confirmed).toBe(false);
    expect(v.ownerName.source?.label).toMatch(/job contact/);
    expect(v.ownerName.value).toBe("Sam Sample");
    expect(v.suburb.value).toBe("Scarborough");
    expect(v.genPvKw.value).toBe("6.6");
    expect(v.genTypes.value).toBe("PV; Battery");
    expect(v.inverters.value).toBe("Fronius - Primo GEN24 6.0 Plus - INV-TEST-001");
    expect(v.batteries.value).toBe("BYD - HVS 10.2 - BAT-TEST-001");
    expect(v.voltageLevel.value).toBe("Single Phase 240V");
    expect(v.altSupplyMode.value).toBe("Yes");
    expect(v.workDescription.value).toBe("Installation of 6.6kW array, with a 6.0kW Fronius inverter and 10.24kWh of BYD battery storage.");
    expect(v.workDescription.source?.label).toMatch(/test/i);
    expect(v.dateTested.value).toBe("04/12/2026");
    expect(v.ewName.value).toBe(exampleRoster[0].name);
    expect(v.ewLicence.value).toBe(exampleRoster[0].licence);
  });

  it("turns required fields and bad site IDs red on save", () => {
    const draft = start();
    draft.values.nmi = { value: "80012345671", confirmed: true };
    draft.values.ownerName = { value: "" };
    draft.values.ownerPhone = { value: "" };
    draft.values.ownerEmail = { value: "" };
    draft.values.pnStatus = { value: "Already lodged", confirmed: true };
    draft.values.pnNumber = { value: "" };
    const ids = blockingIssues(issuesForDraft(draft, "mock")).map((i) => i.id);
    for (const id of ["nmi", "pnNumber", "ownerName", "ownerPhone", "supplyArrangement", "signature", "temporarySupply"]) expect(ids).toContain(id);
  });

  it("is complete after a demo fill and builds the pack in eNotice order", async () => {
    const draft = applyFormDemoFill(start(), SIG);
    draft.values.pnNumber = { value: "E1234567", confirmed: true };
    expect(blockingIssues(issuesForDraft(draft, "mock"))).toEqual([]);
    const pack = buildEnoticePack({ jobNumber: "10482", address: job.address, values: draft.values, when: new Date("2026-12-05T01:00:00Z") });
    expect(pack.status).toBe("NOT LODGED");
    const order = pack.screens.map((s) => `${s.flow[0]}:${s.screen}`);
    expect(order.slice(0, 4)).toEqual(["P:Electrical Contractor", "P:Type of Work", "P:Meter Details", "P:Installation Location"]);
    expect(order).toContain("N:Certification of Electrical Installing Work");
    expect(order.indexOf("N:Preliminary Notice Details")).toBeGreaterThan(order.indexOf("P:Review and Certify"));
    expect(order.indexOf("E:Notice of Completion Details")).toBeGreaterThan(order.indexOf("N:Review and Certify"));
    const meter = pack.screens.find((s) => s.screen === "Meter Details")!.fields.find((f) => f.id === "meterNumber")!;
    expect(meter.value).toBe("0512345678");
    expect(pack.screens.flatMap((s) => s.fields).some((f) => f.id === "nmi")).toBe(false);
    expect(pack.nmi?.value).toBe("80012345672");
    const retailer = pack.screens.find((s) => s.screen === "Retailer Reference")!.fields[0];
    expect(retailer.applies).toBe(false);
    expect(JSON.parse(JSON.stringify(pack)).screens.length).toBe(pack.screens.length);

    const input = { jobNumber: "10482", address: job.address, clientName: job.companyName, values: draft.values };
    const esc = await PDFDocument.load(await renderEscDraft(input));
    const packPdf = await PDFDocument.load(await renderLodgementPack(input, pack));
    expect(esc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(packPdf.getPageCount()).toBeGreaterThanOrEqual(3);

    const note = nocNote({ jobNumber: "10482", address: job.address, values: draft.values, files: ["a.pdf", "b.pdf", "b.json"] });
    expect(note.split("\n")[0]).toBe("NOC/ESC prepared, NOT yet lodged");
    expect(note).toContain("E1234567");
  });

  it("defaults to a Preliminary Notice not lodged yet: E number optional, pack starts with the PN", () => {
    const draft = applyFormDemoFill(start(), SIG);
    expect(draft.values.pnStatus.value).toBe("Not lodged yet – lodge it now");
    expect(draft.values.pnNumber?.value || "").toBe("");
    expect(blockingIssues(issuesForDraft(draft, "mock"))).toEqual([]);
    const pack = buildEnoticePack({ jobNumber: "10482", address: job.address, values: draft.values });
    expect(pack.screens[0].flow).toBe("Preliminary Notice");
    expect(pack.screens[0].note).toMatch(/Lodge Preliminary Notice/);
    const pnReview = pack.screens.find((s) => s.flow === "Preliminary Notice" && s.screen === "Review and Certify")!;
    expect(pnReview.action).toMatch(/write the E number/);
    const nocPn = pack.screens.find((s) => s.screen === "Preliminary Notice Details")!.fields.find((f) => f.id === "pnNumber")!;
    expect(nocPn.value).toMatch(/step A/);
    expect(nocNote({ jobNumber: "10482", address: job.address, values: draft.values, files: [] })).toMatch(/NOT lodged yet/);
    draft.values.pnNumber = { value: "12345", confirmed: true };
    expect(blockingIssues(issuesForDraft(draft, "mock")).map((i) => i.id)).toContain("pnNumber");
  });

  it("names files and recognises the saved pack", () => {
    const name = nocEsc.filename({ jobNumber: "10482", values: {}, when: new Date(2026, 11, 5) });
    expect(name).toBe("eNotice-lodgement-pack-10482-2026-12-05.pdf");
    expect(nocEsc.matches.test(name)).toBe(true);
    expect(nocEsc.matches.test("ESC-DRAFT-for-lodgement-10482-2026-12-05.pdf")).toBe(false);
  });
});
