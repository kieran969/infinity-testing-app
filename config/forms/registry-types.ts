import type { FieldValue, SectionDef, TemplateDef } from "@/lib/sheets/types";

/** What the form gets from the ServiceM8 job when it starts. */
export type FormJob = {
  uuid: string;
  jobNumber: string;
  address: string;
  companyName: string;
  description: string;
  purchaseOrder?: string;
  /** Site contact from ServiceM8 (NOC owner/occupier). */
  contact?: { name: string; phone: string; email: string };
  /** ServiceM8 badge uuids on the job. */
  badges?: string[];
  categoryUuid?: string;
};

export type FormFileContext = {
  jobNumber: string;
  values: Record<string, { value?: string } | undefined>;
  when: Date;
};

/**
 * One field document. Add a file that exports one of these and list it in config/forms/index.ts.
 * The shared job page, sheet page, validation, PDF renderers, save and offline queue do the rest.
 */
export type FormDefinition = {
  /** Picker card. Definitions with the same group show as one card with variant buttons. */
  group: string;
  groupName: string;
  groupShort: string;
  /** Variant label inside the card, e.g. "Solar + Battery". */
  variant?: string;
  template: TemplateDef;
  /** Sections owned by this form. template.sectionIds may also use the shared commissioning sections. */
  sections: SectionDef[];
  /** Shared PDF renderer: "take5" (safety forms), "report" (client report), "certificate" (test sheet). */
  pdf: "take5" | "report" | "certificate" | "noc" | "warranty";
  /** Start at the data plate photo step (plate prefill) before the form. */
  usesPlates?: boolean;
  /** Shows the signage photo step (sticker AI check). */
  usesSignage?: boolean;
  /** PDF filename saved to ServiceM8. */
  filename: (ctx: FormFileContext) => string;
  /** Recognises PDFs this form saved, from ServiceM8 attachment names. */
  matches: RegExp;
  /** Values filled from the job when the form starts (tech name, date and time are added for every form). */
  prefill?: (job: FormJob) => Record<string, string>;
  /** Usual answers (not from the job). Shown as "Usual answer, check it" and need confirming. */
  defaults?: (job: FormJob) => Record<string, string>;
  /** Company details (licence, registered name). */
  companyValues?: () => Record<string, string>;
  /** Values taken from the latest test sheet / report for the job (equipment, serials, results). */
  fromTest?: (values: Record<string, FieldValue | undefined>) => Record<string, string>;
  /** Form-level checks beyond required fields (e.g. "at least one contact"). Each message turns red and blocks the save. */
  check?: (values: Record<string, FieldValue | undefined>) => { id: string; message: string }[];
  /** Info / warning banners shown at the top of a step (e.g. the warranty eligibility check). Never block the save. */
  banners?: (values: Record<string, FieldValue | undefined>, sectionId: string) => { tone: "ok" | "warn" | "danger"; title: string; text: string }[];
  /** Picked by default on matching jobs. */
  suggest?: (job: FormJob) => boolean;
  /** One line for the AI assistant about what this form is for. */
  assistantContext: string;
  /** Diary note headline. */
  noteTitle: string;
};
