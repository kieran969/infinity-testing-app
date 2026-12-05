import type { FieldDef, SectionDef } from "@/lib/sheets/types";

export const RISK = ["Low", "Medium", "High", "Extreme"];
export const YES_NO = ["Yes", "No"];
export const YES_NA = ["Yes", "N/A"];
export const YES_NO_NA = ["Yes", "No", "N/A"];

/** A Stop and Think / checklist line that should be Yes. "No" turns red and needs a note. */
export function yes(id: string, label: string, options = YES_NO, extra: Partial<FieldDef> = {}): FieldDef {
  return { id, label, type: "choice", options, required: true, badValues: ["No"], ...extra };
}

export type HazardDef = {
  key: string;
  label: string;
  /** Controls copied from Infinity's generated Take 5 PDFs. */
  controls: string[];
  /** Extra controls added because the samples never ticked any for this hazard (not from the template). */
  inferred?: string[];
};

/** One hazard row: Present, Before, Controls, After (the IES-T5 table columns). */
export function hazardFields(h: HazardDef): FieldDef[] {
  const present = { field: `hz.${h.key}.present`, in: ["Yes"] };
  return [
    { id: `hz.${h.key}.present`, label: h.label, type: "choice", options: YES_NO, required: true, group: h.key },
    { id: `hz.${h.key}.before`, label: "Risk before controls", type: "choice", options: RISK, required: true, showIf: present, group: h.key },
    {
      id: `hz.${h.key}.controls`,
      label: "Controls",
      type: "multi",
      options: [...h.controls, ...(h.inferred || [])],
      allowOther: true,
      required: true,
      showIf: present,
      group: h.key,
    },
    { id: `hz.${h.key}.after`, label: "Risk after controls", type: "choice", options: RISK, required: true, showIf: present, group: h.key },
  ];
}

export function photosSection(id: string, title = "Photos (optional)"): SectionDef {
  return {
    id,
    title,
    summary: "Optional. Add photos of the work area, hazards or controls. They are added to the PDF.",
    layout: "details",
    fields: [1, 2, 3, 4].map((n) => ({
      id: `photo${n}`,
      label: `Photo ${n}`,
      type: "text" as const,
      placeholder: "Caption (optional)",
      photoEvidence: true,
    })),
  };
}
