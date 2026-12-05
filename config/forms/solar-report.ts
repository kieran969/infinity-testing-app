import type { SectionDef, TemplateDef } from "@/lib/sheets/types";
import type { FormDefinition } from "./registry-types";
import { isoDay, safePart } from "./util";

/**
 * Solar Test & Report: client-facing version of the commissioning sheet.
 * Reuses every commissioning test section unchanged and adds the report photo gallery,
 * the recommendations and the polished client PDF. One variant per commissioning template
 * (solar, battery, solar + battery) so nothing from the test sheet is lost.
 * Photo slots follow Kieran's brief; the SOLAR INSPECTION REPORT form in ServiceM8 was used as a field reference.
 */
export const REPORT_PHOTO_SLOTS: { id: string; label: string; hint: string; when?: string[] }[] = [
  { id: "photo.array", label: "Panels / array", hint: "Whole array from the ground or roof, plus any defects." },
  { id: "photo.inverter", label: "Inverter", hint: "Inverter installed, display showing generation or status." },
  { id: "photo.battery", label: "Battery", hint: "Battery installed, clearances and signage visible.", when: ["battery"] },
  { id: "photo.switchboard", label: "Switchboard", hint: "Main switchboard with solar / battery breakers and labels." },
  { id: "photo.cabling", label: "Cabling", hint: "DC and AC cable runs, conduit and isolators." },
  { id: "photo.plates", label: "Data plates", hint: "Data plate photos from step 1 are added automatically. Add another here if needed." },
];

export const reportSections: SectionDef[] = [
  {
    id: "report-photos",
    title: "Report photos",
    summary: "These photos go in the client report. Each slot is prompted. You can skip one, but the report shows it as not supplied.",
    layout: "details",
    fields: [
      ...REPORT_PHOTO_SLOTS.map((slot) => ({
        id: slot.id,
        label: slot.label,
        type: "text" as const,
        placeholder: "Caption",
        hint: slot.hint,
        photoEvidence: true,
        photoPrompt: slot.id !== "photo.plates",
        when: slot.when,
      })),
      ...[1, 2, 3].map((n) => ({
        id: `photo.extra${n}`,
        label: `Extra photo ${n} (optional)`,
        type: "text" as const,
        placeholder: "Caption",
        photoEvidence: true,
      })),
    ],
  },
  {
    id: "report-summary",
    title: "Summary for the client",
    summary: "Plain English. The client reads this page first.",
    layout: "details",
    fields: [
      { id: "systemSummary", label: "System description", type: "text", placeholder: "6.6 kW solar with 10 kWh battery, single phase" },
      { id: "recommendations", label: "Recommendations", type: "textarea", required: true, hint: "Write None if there are none." },
    ],
  },
];

const VARIANT_NAMES: Record<string, string> = { solar: "Solar", battery: "Battery", "solar-battery": "Solar + Battery" };

/** One report variant per commissioning template: the same tests, plus photos, summary and the client PDF. */
export function solarReportDefinitions(commissioning: TemplateDef[]): FormDefinition[] {
  return commissioning.map((base) => {
    const ids = base.sectionIds.filter((id) => id !== "completion");
    return {
      group: "solar-report",
      groupName: "Solar Test & Report",
      groupShort: "Client report: data plates prefill, tests, photos, result and signature.",
      variant: VARIANT_NAMES[base.id] || base.name,
      template: {
        id: `report-${base.id}`,
        name: `Solar Test & Report (${VARIANT_NAMES[base.id] || base.name})`,
        short: base.short,
        features: base.features,
        kind: "form",
        sectionIds: [...ids, "report-photos", "report-summary", "completion"],
        form: {
          title: "SOLAR TEST & COMMISSIONING REPORT",
          subtitle: "System test results",
          code: "IES-TR-01 Rev 1",
          basis:
            "Existing Infinity commissioning sheet tests (unchanged) plus report photos and summary. SOLAR INSPECTION REPORT form in ServiceM8 used as a field reference.",
        },
      },
      sections: reportSections,
      pdf: "report",
      usesPlates: true,
      usesSignage: true,
      filename: (ctx) => `Infinity-Solar-Test-Report-${safePart(ctx.jobNumber, "job")}-${isoDay(ctx.when)}.pdf`,
      matches: /^Infinity-Solar-Test-Report-/i,
      assistantContext:
        "Client-facing solar / battery test and commissioning report. Same tests as the commissioning sheet; the PDF goes to the client, so recommendations and defects should be plain English.",
      noteTitle: "Solar test report",
    } satisfies FormDefinition;
  });
}
