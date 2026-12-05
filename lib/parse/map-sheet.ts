import type { Confidence } from "@/lib/sheets/types";
import type { ParsedItem } from "./notes";

export type PrefillSource = {
  kind: "note" | "photo" | "job" | "calculated" | "company" | "document" | "datasheet";
  label: string;
  excerpt?: string;
  confidence: Confidence;
  attachmentId?: string;
  plateSlot?: string;
  calcValue?: string;
  filledValue?: string;
  url?: string;
};

export type Prefill = {
  value: string;
  source: PrefillSource;
};

const NAMEPLATE_KEYS = new Set([
  "inverterMake",
  "inverterModel",
  "inverterSerial",
  "inverterKw",
  "inverterKva",
  "inverterPhases",
  "batteryMake",
  "batteryModel",
  "batterySerial",
  "batteryKwh",
  "batteryVoltage",
  "panelMake",
  "panelModel",
  "panelWp",
  "panelVoc",
  "panelIsc",
  "panelVmp",
  "panelImp",
  "chemistry",
]);

function rank(c: Confidence): number {
  return c === "high" ? 3 : c === "medium" ? 2 : 1;
}

function put(map: Map<string, Prefill>, key: string, next: Prefill) {
  const prev = map.get(key);
  if (!prev) {
    map.set(key, next);
    return;
  }
  if (next.value === prev.value) {
    if (next.source.kind === "photo" && (NAMEPLATE_KEYS.has(key) || rank(next.source.confidence) >= rank(prev.source.confidence))) {
      map.set(key, next);
      return;
    }
    if (rank(next.source.confidence) > rank(prev.source.confidence)) map.set(key, next);
    return;
  }
  const preferPhoto = NAMEPLATE_KEYS.has(key) && (next.source.kind === "photo" || prev.source.kind === "photo");
  if (preferPhoto) {
    const photo = next.source.kind === "photo" ? next : prev;
    const other = photo === next ? prev : next;
    map.set(key, {
      value: photo.value,
      source: {
        ...photo.source,
        confidence: "medium",
        excerpt: `Photo reads “${photo.value}”. Other source says “${other.value}”. Confirm the plate.`,
      },
    });
    return;
  }
  if (rank(next.source.confidence) > rank(prev.source.confidence)) map.set(key, next);
  else if (rank(next.source.confidence) === rank(prev.source.confidence)) {
    map.set(key, {
      ...prev,
      source: {
        ...prev.source,
        confidence: "medium",
        excerpt: `Two sources differ (“${prev.value}” and “${next.value}”). Left as “${prev.value}”.`,
      },
    });
  }
}

export function mapToFields(input: {
  job?: { clientName?: string; address?: string; jobNumber?: string };
  notes: ParsedItem[];
  vision?: (ParsedItem & { attachmentId?: string; plateSlot?: string })[];
  contractorLicence?: string;
}): Record<string, Prefill> {
  const map = new Map<string, Prefill>();

  if (input.job?.clientName) {
    put(map, "clientName", {
      value: input.job.clientName,
      source: { kind: "job", label: "ServiceM8 job", confidence: "high" },
    });
  }
  if (input.job?.address) {
    put(map, "siteAddress", {
      value: input.job.address,
      source: { kind: "job", label: "ServiceM8 job", confidence: "high" },
    });
  }
  if (input.job?.jobNumber) {
    put(map, "jobNumber", {
      value: input.job.jobNumber,
      source: { kind: "job", label: "ServiceM8 job", confidence: "high" },
    });
  }
  if (input.contractorLicence) {
    put(map, "contractorLicence", {
      value: input.contractorLicence,
      source: { kind: "company", label: "Infinity contractor licence", confidence: "high", excerpt: "Published contractor licence. Confirm it is the licence for this job." },
    });
  }

  for (const item of input.notes) {
    put(map, item.key, {
      value: item.value,
      source:
        item.origin === "description"
          ? { kind: "job", label: "From job description", excerpt: item.excerpt, confidence: item.confidence }
          : { kind: "note", label: "Job note", excerpt: item.excerpt, confidence: item.confidence },
    });
  }
  for (const item of input.vision || []) {
    if (!item.value || !item.value.trim()) continue;
    put(map, item.key, {
      value: item.value.trim(),
      source: {
        kind: "photo",
        label: item.plateSlot ? `${labelForSlot(item.plateSlot)} photo` : "Job photo",
        excerpt: item.excerpt,
        confidence: item.confidence,
        attachmentId: item.attachmentId,
        plateSlot: item.plateSlot,
      },
    });
  }

  const panelVoc = Number(map.get("panelVoc")?.value);
  const count = Number(map.get("stringCount")?.value || "0");
  if (Number.isFinite(panelVoc) && panelVoc > 0) {
    for (let i = 1; i <= count; i++) {
      const modules = Number(map.get(`s${i}.moduleCount`)?.value);
      if (!Number.isFinite(modules) || modules <= 0) continue;
      const expected = (panelVoc * modules).toFixed(1);
      put(map, `s${i}.vocExpected`, {
        value: expected,
        source: {
          kind: "calculated",
          label: "Nameplate Voc × modules",
          confidence: "medium",
          excerpt: `STC only: ${panelVoc} V × ${modules} modules = ${expected} V. Not temperature-corrected. Confirm before you rely on it.`,
        },
      });
    }
  }

  return Object.fromEntries(map);
}

function labelForSlot(slot: string): string {
  if (slot === "inverter") return "Inverter data plate";
  if (slot === "battery") return "Battery data plate";
  if (slot === "panel") return "Panel data plate";
  return "Photo";
}
