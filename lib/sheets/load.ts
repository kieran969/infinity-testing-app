import platesJson from "@/config/templates/plates.json";
import sectionsJson from "@/config/templates/sections.json";
import signageJson from "@/config/templates/signage.json";
import templatesJson from "@/config/templates/templates.json";
import type {
  FieldDef,
  PlateSlotDef,
  SectionDef,
  SignageSectionDef,
  StickerDef,
  TemplateDef,
} from "./types";

export function listTemplates(): TemplateDef[] {
  return templatesJson as TemplateDef[];
}

export function getTemplate(id: string): TemplateDef | undefined {
  return listTemplates().find((t) => t.id === id);
}

function featureOn(when: string[] | undefined, features: string[]): boolean {
  if (!when || when.length === 0) return true;
  return when.some((w) => features.includes(w));
}

export function sectionsFor(templateId: string): SectionDef[] {
  const template = getTemplate(templateId);
  if (!template) return [];
  const all = sectionsJson as SectionDef[];
  return template.sectionIds
    .map((id) => all.find((s) => s.id === id))
    .filter((s): s is SectionDef => !!s)
    .filter((s) => featureOn(s.when, template.features))
    .map((s) => ({
      ...s,
      fields: s.fields.filter((f) => featureOn(f.when, template.features)),
    }));
}

export function signageFor(templateId: string): SignageSectionDef[] {
  const template = getTemplate(templateId);
  if (!template) return [];
  const raw = signageJson as { intro: string; sections: SignageSectionDef[] };
  return raw.sections
    .filter((s) => featureOn(s.when, template.features))
    .map((s) => ({
      ...s,
      stickers: s.stickers.filter((st) => featureOn(st.when, template.features)),
    }));
}

export function signageIntro(): string {
  return (signageJson as { intro: string }).intro;
}

export function platesFor(templateId: string): PlateSlotDef[] {
  const template = getTemplate(templateId);
  if (!template) return [];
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

export function flattenFields(
  templateId: string,
  values: Record<string, { value?: string } | undefined>,
): FlatField[] {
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
