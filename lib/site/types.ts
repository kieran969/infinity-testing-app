/** On-site tools: variations, panel layout approvals, "I'm stuck" threads, the ServiceM8 write-back outbox. */

export type VarItem = { id: string; name: string; unit: string; price: number | null; active: boolean; order: number; note: string };

export type VarLine = { itemId: string; name: string; unit: string; qty: number; price: number | null };

export type LayoutChange = {
  /** Photo id of the marked-up image (layout or roof photo with the new positions drawn on). */
  markupPhotoId: string;
  /** Where the background came from: "pylon", "attachment:<uuid>" or "photo". */
  background: string;
  reasons: string[];
  productionImpact: string;
};

export type VariationKind = "variation" | "layout";
export type VariationStatus = "draft" | "awaiting" | "signed" | "cancelled";

export type Variation = {
  id: string;
  kind: VariationKind;
  jobUuid: string;
  jobNumber: string;
  address: string;
  customer: string;
  status: VariationStatus;
  lines: VarLine[];
  reason: string;
  photoIds: string[];
  layout: LayoutChange | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  /** Approve link token (only while awaiting; cleared once signed or cancelled). */
  token: string | null;
  tokenExpires: string | null;
  signedAt: string | null;
  signerName: string | null;
  signaturePhotoId: string | null;
  signedVia: "phone" | "link" | null;
  writeback: WritebackResult | null;
};

export type Source = { url: string; title: string };
export type Suggest = "fixed" | "warranty" | "escalate" | "call" | "stop-work";
export type StuckMessage = {
  id: string;
  author: string;
  authorName: string;
  role: "tech" | "office" | "ai";
  text: string;
  transcript: string;
  photoIds: string[];
  at: string;
  /** AI replies: web sources and internal references it used. */
  sources?: Source[];
  refs?: string[];
  suggest?: Suggest[];
  /** AI reply produced without the model (no key / model error): guides search only. */
  fallback?: boolean;
};
export type StuckThread = {
  id: string;
  jobUuid: string;
  jobNumber: string;
  address: string;
  staffId: string;
  staffName: string;
  /** ai = talking to the fault-finding assistant; open = escalated, waiting on the office; answered; closed. */
  status: "ai" | "open" | "answered" | "closed";
  outcome: "fixed" | "warranty" | "escalated" | "called" | null;
  /** Fix summary (when fixed), offered to the office as a handbook FAQ. */
  fix: string;
  faqSuggested: boolean;
  createdAt: string;
  updatedAt: string;
  handbook: boolean;
  messages: StuckMessage[];
  writebacks: WritebackResult[];
};

export type WritebackMode = "dry-run" | "mock" | "live";
export type WritebackPlan = {
  jobNumber?: string;
  note: string;
  attachments: { name: string; contentType: string; bytes: number }[];
  lineItems: { name: string; qty: number; price: number | null }[];
};
export type WritebackResult = { id: string; mode: WritebackMode; at: string; ok: boolean; plan: WritebackPlan; error?: string; refs?: string[] };

export type SiteSettings = {
  /** Real ServiceM8 writes for variations, approvals and stuck threads. OFF until Kieran picks a test job. */
  liveWriteback: boolean;
  /** When set, live writes only go to these job numbers (everything else stays a dry run). */
  liveJobs: string[];
  /** Add priced variation lines as job materials (line items) as well as the note + PDF. */
  lineItems: boolean;
  /** I'm stuck / stop-work "no access" guide: minutes to wait for the customer before escalating. */
  noShowWaitMin: number;
  /** Office wording for the export limit (commissioning guides, job brief, fault-finding AI). */
  exportLimitText: string;
  /** Office phone for tap-to-call on the brief ("no prelim approval" warning). Set by the office; never in the repo. */
  officePhone: string;
};

/** Settings every installer sees (no write-back details). */
export type FieldSettings = Pick<SiteSettings, "noShowWaitMin" | "exportLimitText" | "officePhone">;

export const DEFAULT_EXPORT_TEXT =
  "Without emergency solar management (CSIP-AUS), set a static (soft) export limit of 1.5 kW with a 1.5 kW failsafe. With emergency solar management active: up to 5 kW (large LV) or 3 kW (small LV shared network, or per unit on a shared connection point). Always match the Western Power approval, and don't tell the customer they can export more than 1.5 kW until Western Power issues the Authority to Operate.";

export const LAYOUT_REASONS = ["Shading", "Vents / penetrations", "Roof condition", "Not enough space", "Other"] as const;

/** Fixed export default when a job has no Western Power / Synergy preliminary approval. */
export const DEFAULT_EXPORT_KW = 1.5;
export const NO_PRELIM_TEXT = "No prelim approval found on this job. Don't set export above the 1.5 kW fixed default; check with the office before commissioning.";
