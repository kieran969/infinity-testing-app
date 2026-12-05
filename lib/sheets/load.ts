import platesJson from "@/config/templates/plates.json";
import sectionsJson from "@/config/templates/sections.json";
import signageJson from "@/config/templates/signage.json";
import templatesJson from "@/config/templates/templates.json";
import signageReferenceJson from "@/config/knowledge/signage-reference.json";
import { FORMS, type FormDefinition } from "@/config/forms";
import type {
  FieldDef,
  PlateSlotDef,
  SectionDef,
  SignageSectionDef,
  StickerDef,
  TemplateDef,
} from "./types";

/** Commissioning test sheet templates (Solar Testing). */
export function listTemplates(): TemplateDef[] {
  return templatesJson as TemplateDef[];
}

/** Every form in the registry, in picker order. */
export function listForms(): FormDefinition[] {
  return FORMS;
}

export function getForm(templateId: string): FormDefinition | undefined {
  return FORMS.find((f) => f.template.id === templateId);
}

export function getTemplate(id: string): TemplateDef | undefined {
  return getForm(id)?.template || listTemplates().find((t) => t.id === id);
}

/** True for the Take 5s and the report; false for the original commissioning sheet. */
export function isFormTemplate(id: string): boolean {
  return getTemplate(id)?.kind === "form";
}

const allSections: SectionDef[] = [
  ...(sectionsJson as SectionDef[]),
  ...FORMS.flatMap((f) => f.sections).filter((s, i, list) => list.findIndex((o) => o.id === s.id) === i),
];

type Values = Record<string, { value?: string } | undefined>;

/** showIf: another field (same repeat prefix) holds one of the values. "*" means any value. */
export function fieldVisible(field: { showIf?: { field: string; in: string[] } }, values: Values, prefix = ""): boolean {
  if (!field.showIf) return true;
  const raw = (values[`${prefix}${field.showIf.field}`]?.value || "").trim();
  if (field.showIf.in.includes("*")) return raw.length > 0;
  return field.showIf.in.includes(raw);
}

function featureOn(when: string[] | undefined, features: string[]): boolean {
  if (!when || when.length === 0) return true;
  return when.some((w) => features.includes(w));
}

export function sectionsFor(templateId: string): SectionDef[] {
  const template = getTemplate(templateId);
  if (!template) return [];
  return template.sectionIds
    .map((id) => allSections.find((s) => s.id === id))
    .filter((s): s is SectionDef => !!s)
    .filter((s) => featureOn(s.when, template.features))
    .map((s) => ({
      ...s,
      fields: s.fields.filter((f) => featureOn(f.when, template.features)),
    }));
}

export type SignRef = StickerDef & {
  location: string;
  photoArea: string;
  confidence: "high" | "check";
  note?: string;
};

/** Job equipment the signage list depends on. Unknown flags (undefined) keep the sign in the list. */
export type SignageFlags = { pv?: boolean; battery?: boolean; backup?: boolean; threePhase?: boolean; rooftopIsolator?: boolean };

const FLAG_OF: Record<string, keyof SignageFlags> = {
  pv: "pv",
  battery: "battery",
  backup: "backup",
  "three-phase": "threePhase",
  "rooftop-isolator": "rooftopIsolator",
};

/** The curated signage reference (config/knowledge/signage-reference.json): sticker AI check and assistant both read it. */
export function signageReference(): {
  version: string;
  intro: string;
  verifyNote: string;
  sources: string[];
  locations: Record<string, string>;
  signs: SignRef[];
} {
  return signageReferenceJson as never;
}

export function signsFor(flags: SignageFlags): SignRef[] {
  return signageReference().signs.filter((sign) =>
    (sign.when || []).every((cond) => {
      const key = FLAG_OF[cond];
      if (!key) return true;
      return flags[key] !== false;
    }),
  );
}

export function signageFor(templateId: string): SignageSectionDef[] {
  const template = getTemplate(templateId);
  if (!template) return [];
  const form = getForm(templateId);
  if (form && !form.usesSignage) return [];
  const flags: SignageFlags = { pv: template.features.includes("pv"), battery: template.features.includes("battery") };
  const signs = signsFor(flags);
  const raw = signageJson as { intro: string; sections: SignageSectionDef[] };
  return raw.sections
    .filter((s) => featureOn(s.when, template.features))
    .map((s) => ({
      ...s,
      stickers: signs
        .filter((sign) => sign.photoArea === s.id)
        .map(({ id, name, wording, where, clause, tone }) => ({ id, name, wording, where, clause, ...(tone ? { tone } : {}) })),
    }));
}

export function signageIntro(): string {
  return signageReference().intro;
}

export function platesFor(templateId: string): PlateSlotDef[] {
  const template = getTemplate(templateId);
  if (!template) return [];
  const form = getForm(templateId);
  if (form && !form.usesPlates) return [];
  return (platesJson as PlateSlotDef[]).filter((p) => featureOn(p.when, template.features));
}

export function repeatFieldId(index: number, fieldId: string): string {
  return `s${index}.${fieldId}`;
}

export type FlatField = {
  id: string;
  section: SectionDef;
  field: FieldDef;
  repeatIndex?: number;
};

export function stringCountFrom(values: Record<string, { value?: string } | undefined>): number {
  const raw = Number(values.stringCount?.value);
  if (!Number.isFinite(raw) || raw < 1) return 1;
  return Math.min(12, Math.floor(raw));
}

export function flattenFields(templateId: string, values: Values): FlatField[] {
  return flattenAll(templateId, values).filter((flat) => {
    if (flat.section.showIf && !fieldVisible(flat.section, values)) return false;
    return fieldVisible(flat.field, values, flat.repeatIndex ? `s${flat.repeatIndex}.` : "");
  });
}

function flattenAll(templateId: string, values: Values): FlatField[] {
  const out: FlatField[] = [];
  for (const section of sectionsFor(templateId)) {
    if (section.repeat) {
      const count = stringCountFrom(values);
      const n = Math.max(section.repeat.min, Math.min(section.repeat.max, count));
      for (let i = 1; i <= n; i++) {
        for (const field of section.fields) {
          out.push({ id: repeatFieldId(i, field.id), section, field, repeatIndex: i });
        }
      }
    } else {
      for (const field of section.fields) out.push({ id: field.id, section, field });
    }
  }
  return out;
}

export function stickersForSection(section: SignageSectionDef): StickerDef[] {
  return section.stickers;
}
