export type Confidence = "high" | "medium" | "low";

export type Guidance = {
  instrument?: string;
  steps: string[];
  connect?: string;
  safety?: string;
  acceptable?: string;
  clause: string;
};

export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "passfail"
  | "select"
  | "signature"
  | "date"
  /** Button group, one of options (Yes / No, Low / Medium / High, Pass / N/A / Found works). */
  | "choice"
  /** Tick any of options; value is the ticked options joined by "; ". note holds anything typed under Other. */
  | "multi"
  | "time"
  /** Tick several of Infinity's electricians, plus typed lines for others. value is one "Name, licence …, SAA …" per line. */
  | "staffMulti";

/** Show the field only when another field (same repeat prefix) holds one of these values. */
export type ShowIf = { field: string; in: string[] };

/** A name field picked from the staff roster; picking fills the linked licence and SAA fields. */
export type StaffLink = { licence?: string; saa?: string; /** Save the pick on the phone as the default electrician. */ remember?: boolean };

/** Where a section sits in the eNotice portal (for the lodgement pack). */
export type EnoticeScreen = { notice: "PN" | "NOC" | "ESC"; screen: string; guidePage?: number; note?: string };

export type FieldDef = {
  id: string;
  /** Exact eNotice field label, when it differs from the app label. */
  enotice?: string;
  /** Not an eNotice field (kept for Infinity's records only). */
  notEnotice?: boolean;
  /** Show a dropdown of Infinity's electricians plus "Other (type details)". */
  staff?: StaffLink;
  /** This licence or SAA field is filled from the staff picker on that field. */
  staffOf?: string;
  label: string;
  type: FieldType;
  required?: boolean;
  unit?: string;
  placeholder?: string;
  options?: string[];
  minOk?: number;
  maxOk?: number;
  tolerancePercent?: number;
  expectedField?: string;
  allowNa?: boolean;
  /** Note required for every result, including Pass. */
  noteRequired?: boolean;
  /** Note required when the result is Fail. */
  failNote?: boolean;
  when?: string[];
  guidance?: Guidance;
  photoEvidence?: boolean;
  /** Report photo slot: prompt for a photo (non-blocking warning when skipped). */
  photoPrompt?: boolean;
  hint?: string;
  showIf?: ShowIf;
  /** Choice values that should show red / need a note (for example "No" on a must-be-Yes check). */
  badValues?: string[];
  /** Multi: allow an "Other" typed entry. */
  allowOther?: boolean;
  /** Part of a hazard row (rendered as one card in the app and one table row in the PDF). */
  group?: string;
};

export type SectionDef = {
  /** eNotice screen this section maps to. */
  enotice?: EnoticeScreen;
  id: string;
  title: string;
  summary?: string;
  standard?: string;
  mandatory?: boolean;
  when?: string[];
  repeat?: { countKey: string; min: number; max: number; label: string };
  /** Only shown when a field holds one of these values. */
  showIf?: ShowIf;
  /** PDF layout hint for forms. */
  layout?: "details" | "checks" | "hazards" | "declaration" | "readings";
  fields: FieldDef[];
};

export type FormMeta = {
  /** Heading on the PDF, e.g. "PFM TAKE FIVE". */
  title: string;
  subtitle: string;
  /** Form code printed in the footer, e.g. "IES-T5-01 Rev 1". */
  code: string;
  /** Where the field order and wording came from. */
  basis: string;
  /** Final confirmation banner on the PDF. */
  proceedBanner?: string;
  /** Field ids shown in the PDF header box (label: value). */
  headerFields?: string[];
};

export type TemplateDef = {
  id: string;
  name: string;
  short: string;
  features: string[];
  sectionIds: string[];
  /** "form" = Take 5 / service report. Commissioning sheets leave this unset. */
  kind?: "commissioning" | "form";
  form?: FormMeta;
};

export type StickerDef = {
  id: string;
  name: string;
  wording: string;
  where: string;
  clause: string;
  when?: string[];
  tone?: "danger" | "info";
};

export type SignageSectionDef = {
  id: string;
  title: string;
  where: string;
  when?: string[];
  sampleAttachmentId?: string;
  stickers: StickerDef[];
};

export type PlateSlotDef = {
  id: string;
  title: string;
  prompt: string;
  when?: string[];
  sampleAttachmentId?: string;
};

export type FieldValue = {
  value: string;
  naReason?: string;
  note?: string;
  confirmed?: boolean;
  photoDataUrl?: string;
  /** Roster id picked for a staff field, or "other" for typed details. staffMulti: ids joined by ",". */
  staffId?: string;
  source?: {
    kind: "note" | "photo" | "job" | "calculated" | "company" | "device" | "document" | "datasheet";
    label: string;
    excerpt?: string;
    confidence: Confidence;
    attachmentId?: string;
    plateSlot?: string;
    /** The value as calculated, so a tech edit can be told apart and never overwritten. */
    calcValue?: string;
    /** The value as auto-filled from a photo, document or datasheet. */
    filledValue?: string;
    /** Datasheet URL when the value came from the equipment library. */
    url?: string;
  };
};

export type SignageItemResult = {
  id: string;
  status: "present" | "missing" | "wrong" | "illegible" | "not_visible";
  reason: string;
};

export type SignageAiResult = {
  overall: "correct" | "needs_attention";
  summary: string;
  items: SignageItemResult[];
  provider: VisionProviderName;
};

export type VisionProviderName = "openai" | "anthropic" | "mock";

export type SignageSectionState = {
  photos: { name: string; dataUrl?: string; attachmentId?: string }[];
  ai?: SignageAiResult;
  fallbackManual?: boolean;
  fallbackMessage?: string;
  overrideNote?: string;
  manualTick?: boolean;
  manualNa?: boolean;
  manualNote?: string;
};

export type PlateSlotState = {
  photos: { name: string; dataUrl?: string; attachmentId?: string }[];
  unavailable: boolean;
  reason: string;
};

export type SheetDraft = {
  jobId: string;
  templateId: string;
  values: Record<string, FieldValue>;
  plates: Record<string, PlateSlotState>;
  signage: Record<string, SignageSectionState>;
  aiReview?: string;
  includeAiReview?: boolean;
  updatedAt: string;
};
