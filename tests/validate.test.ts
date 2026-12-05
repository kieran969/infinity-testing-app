import { describe, expect, it } from "vitest";
import { flattenFields, sectionsFor, signageFor } from "@/lib/sheets/load";
import { blockingIssues, issuesForDraft, rangeWarning, requiredProgress } from "@/lib/sheets/validate";
import type { FieldValue } from "@/lib/sheets/types";

const REQUIRED = [
  "clientName",
  "installerLicence",
  "contractorLicence",
  "nocNumber",
  "escNumber",
  "mainEarthOhms",
  "acIrMohm",
  "polarityPass",
  "zsResult",
  "rcdTripMs",
  "rcdButton",
  "noParallelMen",
  "neutralContinuityOhms",
  "neutralContinuityResult",
  "menContinuityOhms",
  "menContinuityResult",
  "antiIslandMs",
  "antiIslandPass",
  "overallResult",
];

describe("templates", () => {
  it("keeps the mandatory checks, with guidance, on the solar + battery sheet", () => {
    const sections = sectionsFor("solar-battery");
    const ids = new Set(sections.flatMap((section) => section.fields.map((field) => field.id)));
    for (const id of REQUIRED) expect(ids.has(id), id).toBe(true);
    for (const section of sections) {
      expect(section.mandatory).toBe(true);
      for (const field of section.fields) {
        expect(field.guidance?.clause, field.id).toBeTruthy();
        expect(field.guidance?.steps.length, field.id).toBeGreaterThan(0);
      }
    }
  });

  it("drops the battery plate and battery stickers on solar only", () => {
    expect(signageFor("solar").some((section) => section.id === "battery")).toBe(false);
    expect(signageFor("solar-battery").some((section) => section.id === "battery")).toBe(true);
    expect(sectionsFor("battery").some((section) => section.id === "pv-strings")).toBe(false);
  });
});

describe("range flags", () => {
  it("flags insulation under 1 MΩ and Voc more than 5% from expected", () => {
    expect(rangeWarning({ id: "ir", label: "IR", type: "number", unit: "MΩ", minOk: 1 }, "0.4")).toBe("Out of range: 0.4 MΩ, min 1 MΩ");
    expect(rangeWarning({ id: "voc", label: "Voc", type: "number", unit: "V", tolerancePercent: 5, expectedField: "vocExpected" }, "258", "275.8")).toMatch(/from expected/);
    expect(rangeWarning({ id: "voc", label: "Voc", type: "number", unit: "V", tolerancePercent: 5, expectedField: "vocExpected" }, "308.4", "315.2")).toBeNull();
  });
});

describe("finalise rules", () => {
  it("blocks a pass/fail left blank and an N/A with no reason", () => {
    const values: Record<string, FieldValue> = { stringCount: { value: "1", confirmed: true } };
    const issues = blockingIssues(issuesForDraft({ templateId: "solar", values, signage: {} }, "none"));
    expect(issues.some((issue) => issue.id === "noParallelMen")).toBe(true);
    values.noParallelMen = { value: "na" };
    const again = blockingIssues(issuesForDraft({ templateId: "solar", values, signage: {} }, "none"));
    expect(again.some((issue) => issue.id === "noParallelMen")).toBe(true);
  });

  it("does not block submit when sticker or data-plate photos are missing", () => {
    const issues = issuesForDraft(
      { templateId: "solar-battery", values: { stringCount: { value: "1", confirmed: true } }, signage: {} },
      "mock",
    );
    expect(issues.some((issue) => issue.sectionId === "signage")).toBe(false);
    expect(issues.some((issue) => issue.id === "clientName") && issues.find((issue) => issue.id === "clientName")?.message).toBe("Required");
  });

  it("still blocks a sticker section that was photographed and needs an override", () => {
    const issues = blockingIssues(
      issuesForDraft(
        {
          templateId: "solar-battery",
          values: { stringCount: { value: "1", confirmed: true } },
          signage: {
            inverter: {
              photos: [{ name: "labels.jpg", dataUrl: "data:image/jpeg;base64,abc" }],
              ai: { overall: "needs_attention", summary: "Missing shutdown sign", items: [], provider: "mock" },
            },
          },
        },
        "mock",
      ),
    );
    expect(issues.some((issue) => issue.id === "signage.inverter")).toBe(true);
  });

  it("counts required answers and ignores optional photos", () => {
    const empty = requiredProgress({
      templateId: "solar",
      values: { stringCount: { value: "1", confirmed: true } },
      signage: {},
    });
    expect(empty.total).toBeGreaterThan(empty.done);
    expect(empty.done).toBe(1);
    const named = requiredProgress({
      templateId: "solar",
      values: {
        stringCount: { value: "1", confirmed: true },
        clientName: { value: "Sample", confirmed: true },
      },
      signage: {},
    });
    expect(named.done).toBe(empty.done + 1);
  });

  it("asks for a note on no parallel MEN even when it passes", () => {
    const flat = flattenFields("solar-battery", { stringCount: { value: "1" } }).find((item) => item.id === "noParallelMen");
    expect(flat?.field.noteRequired).toBe(true);
  });
});
