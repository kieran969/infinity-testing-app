import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderCertificate } from "@/lib/pdf/certificate";
import type { FieldValue } from "@/lib/sheets/types";

describe("certificate pdf", () => {
  it("renders a multi-page Infinity certificate", async () => {
    const values: Record<string, FieldValue> = {
      clientName: { value: "Sample: Banksia Court Residence", confirmed: true },
      installerName: { value: "Alex Morgan", confirmed: true },
      installerLicence: { value: "EW184422", confirmed: true },
      overallResult: { value: "pass", confirmed: true },
      nmi: { value: "8001122334", confirmed: true, source: { kind: "note", label: "Job note", confidence: "high" } },
      stringCount: { value: "1", confirmed: true },
    };
    const bytes = await renderCertificate({
      templateName: "Solar + Battery",
      templateId: "solar-battery",
      jobNumber: "10482",
      address: "14 Banksia Court, Scarborough WA 6019",
      clientName: "Sample: Banksia Court Residence",
      values,
      signage: {
        inverter: {
          photos: [],
          ai: {
            overall: "correct",
            summary: "Labels match.",
            provider: "mock",
            items: [{ id: "inverter-ac-isolator", status: "present", reason: "Legible." }],
          },
        },
      },
    });
    expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe("%PDF");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(0);
  });
});