export type Confidence = "high" | "medium" | "low";

export type Guidance = {
  instrument?: string;
  steps: string[];
  connect?: string;
  safety?: string;
  acceptable?: string;
  clause: string;
};

export type FieldType = "text" | "textarea" | "number" | "passfail" | "select" | "signature" | "date";

export type FieldDef = {
  id: string;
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
  hint?: string;
};

export type SectionDef = {
  id: string;
  title: string;
  summary?: string;
  standard?: string;
  mandatory?: boolean;
  when?: string[];
  repeat?: { countKey: string; min: number; max: number; label: string };
  fields: FieldDef[];
};

export type TemplateDef = {
  id: string;
  name: string;
  short: string;
  features: string[];
  sectionIds: string[];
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
