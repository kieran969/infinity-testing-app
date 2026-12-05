import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { FORMS } from "@/config/forms";
import { isProgrammedJob } from "@/config/forms/util";
import { equipmentFlags, runAssistant, signageText } from "@/lib/assistant";
import { applyFormDemoFill } from "@/lib/forms/demo";
import { draftKeyFor, formNote, formsDone, groups, startValues, suggestedGroup } from "@/lib/forms/runtime";
import { renderReport } from "@/lib/pdf/report";
import { renderTake5 } from "@/lib/pdf/take5";
import { flattenFields, getForm, sectionsFor, signageFor, signsFor } from "@/lib/sheets/load";
import { exampleRoster } from "@/lib/staff";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";

const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const pfmJob = {
  uuid: "job-pfm",
  jobNumber: "4402",
  address: "1/8 Challenger Avenue\nParmelia WA 6167",
  companyName: "Programmed Facility Management",
  description: "Programmed HWA. Loc8 JOB-0868251. WO 11280400 1. Replace HWS isolator.",
  purchaseOrder: "JOB-0868251",
};
const solarJob = { uuid: "job-sol", jobNumber: "4232", address: "8C Marchwood Boulevard\nButler WA 6036", companyName: "Sample Client", description: "6.6kW Solar system with 16.64kWh battery storage" };

function draftFor(templateId: string, job = pfmJob): SheetDraft {
  const form = getForm(templateId)!;
  return { jobId: job.uuid, templateId, values: startValues(form, job, exampleRoster[0]), plates: {}, signage: {}, updatedAt: "" };
}

afterEach(() => {
  delete process.env.OPENAI_API_KEY;
});

describe("form registry", () => {
  it("has the six picker cards and every section resolves", () => {
    expect(groups().map((g) => g.group)).toEqual(["take5-pfm", "take5-solar", "solar-report", "solar-testing", "noc-esc", "warranty-claim"]);
    const ids = FORMS.map((f) => f.template.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const form of FORMS) expect(sectionsFor(form.template.id).length).toBe(form.template.sectionIds.filter((id) => sectionsFor(form.template.id).some((s) => s.id === id)).length);
    expect(sectionsFor("report-solar-battery").map((s) => s.id)).toContain("pv-strings");
    expect(sectionsFor("report-solar-battery").map((s) => s.id).slice(-3)).toEqual(["report-photos", "report-summary", "completion"]);
  });

  it("keeps the commissioning sheet unchanged and on its original draft key", () => {
    expect(draftKeyFor("j1", "solar-battery")).toBe("draft:j1");
    expect(draftKeyFor("j1", "take5-pfm")).toBe("draft:j1:take5-pfm");
    expect(signageFor("solar").some((s) => s.id === "battery")).toBe(false);
    expect(signageFor("take5-pfm")).toEqual([]);
  });

  it("defaults Loc8 / Programmed jobs to the Programmed Take 5", () => {
    expect(isProgrammedJob(pfmJob)).toBe(true);
    expect(isProgrammedJob(solarJob)).toBe(false);
    expect(suggestedGroup(pfmJob)).toBe("take5-pfm");
    expect(suggestedGroup(solarJob)).toBe("solar-testing");
  });

  it("prefills job, site and work order details", () => {
    const values = draftFor("take5-pfm").values;
    expect(values.loc8Job.value).toBe("JOB-0868251");
    expect(values.worksOrder.value).toBe("11280400 1");
    expect(values.siteAddress.value).toBe("1/8 Challenger Avenue, Parmelia WA 6167");
    expect(values.techName.value).toBe(exampleRoster[0].name);
    expect(values.techSaa.value).toBe(exampleRoster[0].saa);
    expect(values.signLicence.value).toBe(exampleRoster[0].licence);
    const solar = draftFor("take5-solar", solarJob as never).values;
    expect(solar.customerName.value).toBe("Sample Client");
    expect(solar.system.value).toMatch(/^6\.6kW Solar system/);
  });

  it("lists PDFs the forms saved as done", () => {
    const done = formsDone([
      { uuid: "a", name: "TAKE5_JOB-0872857_WO11296217-1_V1_2026-12-04.pdf" },
      { uuid: "b", name: "SOLAR_TAKE5_4232_DAY1_2026-12-03.pdf" },
      { uuid: "c", name: "Infinity-Solar-Test-Report-4232-2026-12-05.pdf" },
      { uuid: "d", name: "Infinity-Commissioning-4232-solar-battery-2026-12-05.pdf" },
      { uuid: "e", name: "photo.jpg" },
    ]);
    expect(done.map((d) => d.group)).toEqual(["take5-pfm", "take5-solar", "solar-report", "solar-testing"]);
  });
});

describe("take 5 validation", () => {
  it("flags every unanswered item red, including the signature", () => {
    const issues = blockingIssues(issuesForDraft(draftFor("take5-pfm"), "none"));
    const ids = issues.map((i) => i.id);
    expect(ids).toContain("stop.scope");
    expect(ids).toContain("hz.live.present");
    expect(ids).toContain("proceed");
    expect(ids).toContain("signature");
    expect(ids).not.toContain("hz.live.before");
  });

  it("shows hazard and isolation follow-ups only when answered Yes", () => {
    const d = draftFor("take5-pfm");
    d.values["hz.live.present"] = { value: "Yes" };
    d.values["iso.required"] = { value: "No" };
    const ids = flattenFields(d.templateId, d.values).map((f) => f.id);
    expect(ids).toContain("hz.live.controls");
    expect(ids).not.toContain("iso.lock");
  });

  it("blocks Safe to proceed while a risk is still High after controls", () => {
    const filled = applyFormDemoFill(draftFor("take5-pfm"), SIG);
    expect(blockingIssues(issuesForDraft(filled, "none"))).toEqual([]);
    const key = flattenFields(filled.templateId, filled.values).find((f) => f.id.endsWith(".present") && filled.values[f.id].value === "Yes")!.id.replace(".present", "");
    filled.values[`${key}.after`] = { value: "High", confirmed: true };
    const messages = blockingIssues(issuesForDraft(filled, "none")).map((i) => i.message);
    expect(messages.some((m) => m.includes("still High"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Cannot be Yes"))).toBe(true);
  });

  it("needs a note on a No answer", () => {
    const filled = applyFormDemoFill(draftFor("take5-solar", solarJob as never), SIG);
    filled.values["stop.fit"] = { value: "No", confirmed: true };
    expect(blockingIssues(issuesForDraft(filled, "none")).some((i) => i.id === "stop.fit")).toBe(true);
  });
});

describe("form PDFs", () => {
  it("renders the Programmed Take 5 with the Loc8 filename", async () => {
    const filled = applyFormDemoFill(draftFor("take5-pfm"), SIG);
    const bytes = await renderTake5({ templateId: "take5-pfm", jobNumber: "4402", address: pfmJob.address, clientName: pfmJob.companyName, values: filled.values });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(2);
    const name = getForm("take5-pfm")!.filename({ jobNumber: "4402", values: filled.values, when: new Date("2026-12-05T02:00:00Z") });
    expect(name).toBe("TAKE5_JOB-0868251_WO11280400-1_V1_2026-12-05.pdf");
    const note = formNote({ templateId: "take5-pfm", jobNumber: "4402", address: pfmJob.address, values: filled.values, filename: name });
    expect(note).toContain("Safe to proceed: Yes");
  });

  it("renders the solar install Take 5", async () => {
    const filled = applyFormDemoFill(draftFor("take5-solar", solarJob as never), SIG);
    const bytes = await renderTake5({ templateId: "take5-solar", jobNumber: "4232", address: solarJob.address, clientName: "Sample Client", values: filled.values });
    expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe("%PDF");
    expect(getForm("take5-solar")!.filename({ jobNumber: "4232", values: filled.values, when: new Date("2026-12-03T02:00:00Z") })).toBe("SOLAR_TAKE5_4232_DAY1_2026-12-03.pdf");
  });

  it("renders the client report with test tables, photos and result", async () => {
    const values: Record<string, FieldValue> = {
      clientName: { value: "Sample Client", confirmed: true },
      siteAddress: { value: "8C Marchwood Boulevard, Butler WA 6036", confirmed: true },
      installerName: { value: "Alex Morgan", confirmed: true },
      installerLicence: { value: "EW184422", confirmed: true },
      testedAt: { value: "2026-12-05T10:30", confirmed: true },
      panelMake: { value: "Jinko", confirmed: true },
      stringCount: { value: "1", confirmed: true },
      "s1.vocMeasured": { value: "412", confirmed: true },
      polarityPass: { value: "pass", confirmed: true },
      overallResult: { value: "pass", confirmed: true },
      recommendations: { value: "None.", confirmed: true },
      signature: { value: SIG, confirmed: true },
      "photo.inverter": { value: "Inverter running", photoDataUrl: SIG, confirmed: true },
    };
    const bytes = await renderReport({ templateId: "report-solar-battery", jobNumber: "4232", address: solarJob.address, clientName: "Sample Client", values, platePhotos: [{ label: "Panel data plate", dataUrl: SIG }] });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it("prompts for report photos without blocking the save", () => {
    const issues = issuesForDraft({ templateId: "report-solar", values: {}, signage: {} }, "none");
    const photo = issues.filter((i) => i.id === "photo.array");
    expect(photo.length).toBe(1);
    expect(photo[0].kind).toBe("warning");
    expect(issues.some((i) => i.id === "photo.battery")).toBe(false);
  });
});

describe("signage reference and assistant", () => {
  it("tailors the sign list to the equipment", () => {
    expect(signsFor({ pv: true, battery: false }).some((s) => s.location === "battery")).toBe(false);
    expect(signsFor({ pv: true, battery: true }).some((s) => s.id === "battery-isolator")).toBe(true);
    expect(signsFor({ pv: true, rooftopIsolator: false }).some((s) => s.id === "rooftop-dc-isolator")).toBe(false);
    const flags = equipmentFlags("solar-battery", { inverterPhases: { value: "3" } });
    expect(flags).toMatchObject({ pv: true, battery: true, threePhase: true });
    const text = signageText(flags);
    expect(text).toContain('"SOLAR DC"');
    expect(text).toContain("AS/NZS 5139:2019");
    expect(text).toContain("## Main switchboard");
  });

  it("answers from any screen with the signage reference in the prompt", async () => {
    process.env.OPENAI_API_KEY = "test-openai";
    let system = "";
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      system = body.messages[0].content;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: "Checklist", flags: [] }) } }] }));
    });
    const result = await runAssistant(
      { intent: "chat", values: {}, job: { jobNumber: "4232", description: "6.6kW solar with 10kWh battery" }, messages: [{ role: "user", content: "What stickers go where?" }] },
      fetchImpl as unknown as typeof fetch,
    );
    expect(result.reply).toBe("Checklist");
    expect(system).toContain("SIGNAGE REFERENCE");
    expect(system).toContain("BATTERY ISOLATOR");
    expect(system).toContain("Verify against the current standard");
  });
});
