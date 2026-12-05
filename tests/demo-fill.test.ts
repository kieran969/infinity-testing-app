import { describe, expect, it } from "vitest";
import { applyDemoFill } from "@/lib/demo-fill";
import { mapToFields } from "@/lib/parse/map-sheet";
import { parseJobText } from "@/lib/parse/notes";
import { SAMPLE_DESCRIPTION, SAMPLE_READINGS } from "@/lib/servicem8/mock-data";
import { signageFor } from "@/lib/sheets/load";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";
import { mockNameplate, mockSignage } from "@/lib/vision/mock";

describe("demo fill can finalise the sample job", () => {
  it("leaves no blocking issues", () => {
    const fields = mapToFields({
      job: { clientName: "Sample: Banksia Court Residence", address: "14 Banksia Court", jobNumber: "10482" },
      notes: parseJobText(`${SAMPLE_DESCRIPTION}\n${SAMPLE_READINGS}`),
      vision: [
        ...mockNameplate("att-inv-plate", "inverter"),
        ...mockNameplate("att-bat-plate", "battery"),
        ...mockNameplate("att-pan-plate", "panel"),
      ],
      contractorLicence: "EC15355",
    });
    const values: Record<string, FieldValue> = {};
    for (const [id, prefill] of Object.entries(fields)) {
      values[id] = { value: prefill.value, source: prefill.source, confirmed: false };
    }
    const signage: SheetDraft["signage"] = {};
    for (const section of signageFor("solar-battery")) {
      const ai = mockSignage(section.id, [section.sampleAttachmentId || ""], section.sampleAttachmentId);
      signage[section.id] = { photos: [{ name: "sample.png", attachmentId: section.sampleAttachmentId }], ai: ai || undefined };
    }
    const draft = applyDemoFill(
      { jobId: "job-10482", templateId: "solar-battery", values, plates: {}, signage, updatedAt: "" },
      "data:image/png;base64,aaa",
    );
    const issues = blockingIssues(issuesForDraft(draft, "mock"));
    expect(issues.map((issue) => `${issue.id}: ${issue.message}`)).toEqual([]);
  });
});
