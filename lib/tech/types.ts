/**
 * Tech tools that replace the ServiceM8 tech app: check in/out, photos, notes, materials, complete.
 * Every action lands on the ServiceM8 job. Each feature has its own switch, and live writes only reach
 * the job numbers on the office allowlist until "all jobs" is switched on.
 */
export const TECH_FEATURES = ["checkin", "photos", "notes", "materials", "complete", "onmyway"] as const;
export type TechFeature = (typeof TECH_FEATURES)[number];

export const FEATURE_LABEL: Record<TechFeature, string> = {
  checkin: "Check in / out",
  photos: "Photos",
  notes: "Notes",
  materials: "Materials used",
  complete: "Complete job",
  onmyway: "On my way SMS to the customer (ServiceM8 SMS)",
};

export type TechSettings = {
  /** Per-feature switch. Off = the feature is hidden/refused everywhere. */
  features: Record<TechFeature, boolean>;
  /** Job numbers (no #) where live ServiceM8 writes are allowed. */
  allowJobs: string[];
  /** Every job. Off until the office turns it on after testing. */
  allJobs: boolean;
  /** Forgotten check-out push: first after this many hours on site, or from this Perth hour. */
  remindAfterHours: number;
  remindFromHour: number;
  /** Repeat every N minutes until they check out (quiet 22:00–06:00 Perth). */
  remindEveryMin: number;
};

export const DEFAULT_TECH_SETTINGS: TechSettings = {
  features: { checkin: true, photos: true, notes: true, materials: true, complete: true, onmyway: true },
  allowJobs: [],
  allJobs: false,
  remindAfterHours: 9,
  remindFromHour: 17,
  remindEveryMin: 60,
};

/** "live" = writes reach ServiceM8; "mock" = no ServiceM8 key (tests/local); "off" = feature off; "not-enabled" = job not on the allowlist. */
export type TechMode = "live" | "mock" | "off" | "not-enabled";

export type Checkin = {
  activityUuid: string;
  clientId: string;
  staffId: string;
  staffName: string;
  jobUuid: string;
  jobNumber: string;
  startAt: string; // ISO
  endAt: string | null;
  closedBy: string | null; // "app" | "servicem8" | "auto-chain"
  remindedAt: string | null;
  reminders: number;
};

export type TechLog = { id: number; at: string; staffId: string; jobUuid: string; jobNumber: string; kind: string; ok: boolean; mode: string; detail: string };

export type TechResult = Record<string, unknown> & { ok: boolean; kind: string; mode: TechMode; refs: string[]; duplicate?: boolean; conflict?: string };
