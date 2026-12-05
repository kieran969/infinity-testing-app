import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/staff/route";
import { sessionCookie } from "@/lib/auth";
import { applyFormDemoFill } from "@/lib/forms/demo";
import { formNote, startValues } from "@/lib/forms/runtime";
import { renderCertificate } from "@/lib/pdf/certificate";
import { renderReport } from "@/lib/pdf/report";
import { renderTake5 } from "@/lib/pdf/take5";
import { flattenFields, getForm, getTemplate } from "@/lib/sheets/load";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import type { FieldValue } from "@/lib/sheets/types";
import { exampleRoster, fillStaffDefaults, OTHER_STAFF, parseRoster, pickedOption, staffLine, staffPatch } from "@/lib/staff";
import { getRoster } from "@/lib/staff-server";

const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const ROSTER = JSON.stringify([
  { name: "Test Sparky", licence: "ew 123456", saa: "SAA s7654321" },
  { name: "Second Sparky", licence: "EW222222", saa: "S2222222", id: "second" },
  { name: "", licence: "EW1" },
]);
const job = { uuid: "job-pfm", jobNumber: "4402", address: "1 Test Street\nSpearwood WA 6163", companyName: "Programmed Facility Management", description: "Loc8 JOB-0868251. WO 11280400 1.", purchaseOrder: "JOB-0868251" };

let hasPdftotext = true;
try {
  execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
} catch {
  hasPdftotext = false;
}
function pdfText(bytes: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "staff-pdf-"));
  const file = join(dir, "out.pdf");
  writeFileSync(file, bytes);
  return execFileSync("pdftotext", ["-layout", file, "-"]).toString();
}

afterEach(() => {
  delete process.env.STAFF_ROSTER;
});

describe("staff roster", () => {
  it("parses, normalises and drops bad entries", () => {
    const staff = parseRoster(ROSTER);
    expect(staff).toEqual([
      { id: "test-sparky", name: "Test Sparky", licence: "EW123456", saa: "S7654321" },
      { id: "second", name: "Second Sparky", licence: "EW222222", saa: "S2222222" },
    ]);
    expect(parseRoster({ staff: JSON.parse(ROSTER) })).toHaveLength(2);
    expect(parseRoster("not json")).toEqual([]);
    expect(staffLine(staff[0])).toBe("Test Sparky, licence EW123456, SAA S7654321");
  });

  it("comes from STAFF_ROSTER; the fake example list only in mock mode", () => {
    expect(getRoster()).toEqual({ staff: exampleRoster, source: "example" });
    process.env.STAFF_ROSTER = ROSTER;
    expect(getRoster().source).toBe("env");
    expect(getRoster().staff[0].name).toBe("Test Sparky");
    process.env.STAFF_ROSTER = "[]";
    expect(getRoster()).toEqual({ staff: [], source: "invalid" });
    delete process.env.STAFF_ROSTER;
    process.env.SERVICEM8_API_KEY = "test-live-key";
    try {
      expect(getRoster()).toEqual({ staff: [], source: "missing" });
    } finally {
      delete process.env.SERVICEM8_API_KEY;
    }
  });

  it("the committed example file holds only fake people", () => {
    const example = JSON.parse(readFileSync("config/staff.example.json", "utf8")) as { name: string; licence: string; saa: string }[];
    for (const p of example) {
      expect(p.name).toMatch(/Example|Sample/);
      expect(p.licence).toMatch(/^EW0000/);
      expect(p.saa).toMatch(/^S0000/);
    }
  });

  it("/api/staff needs the PIN session and is not cacheable", async () => {
    process.env.STAFF_ROSTER = ROSTER;
    const denied = await GET(new Request("https://app.test/api/staff"));
    expect(denied.status).toBe(401);
    const token = sessionCookie();
    const ok = await GET(new Request("https://app.test/api/staff", { headers: { cookie: `ies_session=${token}` } }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");
    const body = (await ok.json()) as { staff: { name: string }[]; source: string };
    expect(body.source).toBe("env");
    expect(body.staff.map((s) => s.name)).toEqual(["Test Sparky", "Second Sparky"]);
  });
});

describe("staff pickers", () => {
  const staff = parseRoster(ROSTER);

  it("every technician field on all four forms is a roster picker with licence and SAA", () => {
    const want: Record<string, string[]> = {
      "take5-pfm": ["techName", "signName", "worker2Name"],
      "take5-solar": ["techName", "signName", "worker2Name", "worker3Name"],
      "report-solar-battery": ["installerName"],
      "solar-battery": ["installerName"],
    };
    for (const [templateId, ids] of Object.entries(want)) {
      const fields = flattenFields(templateId, {}).map((f) => f.field);
      const all = getTemplate(templateId)!.sectionIds.length ? fields : [];
      for (const id of ids) {
        const def = [...all, ...(getForm(templateId)?.sections.flatMap((s) => s.fields) || [])].find((f) => f.id === id);
        expect(def?.staff, `${templateId} ${id}`).toBeTruthy();
        expect(def?.staff?.licence).toBeTruthy();
        expect(def?.staff?.saa).toBeTruthy();
      }
    }
    const multis = ["take5-pfm", "take5-solar"].map((t) => getForm(t)!.sections.flatMap((s) => s.fields).filter((f) => f.type === "staffMulti").map((f) => f.id));
    expect(multis).toEqual([["othersOnSite"], ["crew"]]);
  });

  it("picking fills name, licence and SAA; Other clears them for typing", () => {
    const field = getForm("take5-pfm")!.sections.flatMap((s) => s.fields).find((f) => f.id === "techName")!;
    const picked = staffPatch(field, "techName", staff[1]);
    expect(picked.techName).toMatchObject({ value: "Second Sparky", staffId: "second" });
    expect(picked.techLicence.value).toBe("EW222222");
    expect(picked.techSaa.value).toBe("S2222222");
    const other = staffPatch(field, "techName", OTHER_STAFF, picked);
    expect(other.techName).toMatchObject({ value: "", staffId: OTHER_STAFF });
    expect(other.techLicence.value).toBe("");
    expect(pickedOption({ value: "Second Sparky" }, staff)).toBe("second");
    expect(pickedOption({ value: "Some Subbie" }, staff)).toBe(OTHER_STAFF);
    expect(pickedOption({ value: "" }, staff)).toBe("");
  });

  it("uses the last picked electrician on the phone as the default, SAA included", () => {
    const values = startValues(getForm("take5-pfm")!, job, staff[0]);
    expect(values.techName).toMatchObject({ value: "Test Sparky", staffId: "test-sparky" });
    expect(values.techSaa.value).toBe("S7654321");
    expect(values.signSaa.value).toBe("S7654321");
  });

  it("subcontractor typed by hand passes validation", () => {
    const filled = applyFormDemoFill({ jobId: job.uuid, templateId: "take5-pfm", values: startValues(getForm("take5-pfm")!, job, {}), plates: {}, signage: {}, updatedAt: "" }, SIG, undefined);
    filled.values.techName = { value: "", staffId: OTHER_STAFF, confirmed: true };
    expect(blockingIssues(issuesForDraft(filled, "none")).some((i) => i.id === "techName")).toBe(true);
    filled.values.techName = { value: "Sub Contractor", staffId: OTHER_STAFF, confirmed: true };
    filled.values.techLicence = { value: "EW999999", staffId: OTHER_STAFF, confirmed: true };
    filled.values.signName = { value: "Sub Contractor", staffId: OTHER_STAFF, confirmed: true };
    expect(blockingIssues(issuesForDraft(filled, "none"))).toEqual([]);
  });
});

describe("technician details on the PDFs", () => {
  const staff = parseRoster(ROSTER);

  it.skipIf(!hasPdftotext)("Take 5 shows name, licence and SAA in the header and sign-off, plus the crew list", async () => {
    const base = startValues(getForm("take5-pfm")!, job, staff[0]);
    const filled = applyFormDemoFill({ jobId: job.uuid, templateId: "take5-pfm", values: base, plates: {}, signage: {}, updatedAt: "" }, SIG);
    filled.values.othersOnSite = { value: [staffLine(staff[1]), "Sub Contractor, licence EW999999"].join("\n"), staffId: "second", note: "Sub Contractor, licence EW999999", confirmed: true };
    const text = pdfText(await renderTake5({ templateId: "take5-pfm", jobNumber: "4402", address: job.address, clientName: job.companyName, values: filled.values }));
    expect(text).toContain("Electrician: Test Sparky, licence EW123456, SAA S7654321");
    expect(text).toContain("Second Sparky, licence EW222222, SAA S2222222; Sub Contractor");
    expect(text).toMatch(/SAA accred\.\s+S7654321/);
    expect(formNote({ templateId: "take5-pfm", jobNumber: "4402", address: job.address, values: filled.values, filename: "x.pdf" })).toContain("SAA S7654321");
  });

  it.skipIf(!hasPdftotext)("report and test sheet show licence and SAA", async () => {
    const values: Record<string, FieldValue> = fillStaffDefaults(flattenFields("report-solar-battery", {}), {
      overallResult: { value: "pass", confirmed: true },
      signature: { value: SIG, confirmed: true },
      stringCount: { value: "1", confirmed: true },
    }, staff[0]);
    expect(values.cecNumber.value).toBe("S7654321");
    const report = pdfText(await renderReport({ templateId: "report-solar-battery", jobNumber: "4232", address: "1 Test Street", clientName: "Client", values }));
    expect(report).toContain("Licence EW123456 | SAA S7654321");
    expect(report).toMatch(/SAA no\.\s+S7654321/);
    const cert = pdfText(await renderCertificate({ templateName: "Solar + Battery", templateId: "solar-battery", jobNumber: "4232", address: "1 Test Street", clientName: "Client", values, signage: {} } as never));
    expect(cert).toContain("Licence EW123456 | SAA S7654321");
  });
});
