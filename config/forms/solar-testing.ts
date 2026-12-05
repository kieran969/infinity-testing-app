import type { TemplateDef } from "@/lib/sheets/types";
import type { FormDefinition } from "./registry-types";
import { isoDay, safePart } from "./util";

const VARIANT_NAMES: Record<string, string> = { solar: "Solar", battery: "Battery", "solar-battery": "Solar + Battery" };

/** The original commissioning sheet, unchanged (sections and templates from config/templates, built by scripts/build-templates.mjs). */
export function solarTestingDefinitions(commissioning: TemplateDef[]): FormDefinition[] {
  return commissioning.map((template) => ({
    group: "solar-testing",
    groupName: "Solar Testing sheet",
    groupShort: "The commissioning test sheet (AS/NZS 3000, 3017, 4777, 5033, 5139).",
    variant: VARIANT_NAMES[template.id] || template.name,
    template: { ...template, kind: "commissioning" as const },
    sections: [],
    pdf: "certificate" as const,
    usesPlates: true,
    usesSignage: true,
    filename: (ctx) => `Infinity-Commissioning-${safePart(ctx.jobNumber, "job")}-${template.id}-${isoDay(ctx.when)}.pdf`,
    matches: /^Infinity-Commissioning-/i,
    assistantContext: "Solar / battery commissioning test sheet.",
    noteTitle: "Commissioning sheet",
  }));
}
