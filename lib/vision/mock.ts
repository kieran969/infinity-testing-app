import signageMock from "@/config/templates/signage-mock.json";
import type { ParsedItem } from "@/lib/parse/notes";
import type { SignageAiResult, SignageItemResult } from "@/lib/sheets/types";

const PLATES: Record<string, ParsedItem[]> = {
  "att-inv-plate": [
    { key: "inverterMake", value: "Fronius", excerpt: "Nameplate: Fronius", confidence: "high" },
    { key: "inverterModel", value: "Primo GEN24 6.0 Plus", excerpt: "Nameplate model Primo GEN24 6.0 Plus", confidence: "high" },
    { key: "inverterSerial", value: "3147559012", excerpt: "Serial 3147559012", confidence: "high" },
    { key: "inverterKw", value: "6.0", excerpt: "AC rating 6.0 kW", confidence: "high" },
    { key: "inverterKva", value: "6.0", excerpt: "6.0 kVA", confidence: "high" },
    { key: "inverterPhases", value: "1", excerpt: "1~ 230 V", confidence: "high" },
  ],
  "att-bat-plate": [
    { key: "batteryMake", value: "BYD", excerpt: "Nameplate: BYD", confidence: "high" },
    { key: "batteryModel", value: "Battery-Box Premium HVS 10.2", excerpt: "HVS 10.2", confidence: "high" },
    { key: "batterySerial", value: "BYDHVS88421", excerpt: "Serial BYDHVS88421", confidence: "high" },
    { key: "batteryKwh", value: "10.24", excerpt: "10.24 kWh", confidence: "high" },
    { key: "batteryVoltage", value: "409.6", excerpt: "Nominal 409.6 V", confidence: "high" },
    { key: "chemistry", value: "LiFePO4", excerpt: "LiFePO4", confidence: "high" },
  ],
  "att-pan-plate": [
    { key: "panelMake", value: "Jinko", excerpt: "Jinko Solar", confidence: "high" },
    { key: "panelModel", value: "Tiger Neo JKM440N-54HL4", excerpt: "JKM440N-54HL4", confidence: "high" },
    { key: "panelWp", value: "440", excerpt: "440 W", confidence: "high" },
    { key: "panelVoc", value: "39.4", excerpt: "Voc 39.40 V", confidence: "high" },
    { key: "panelIsc", value: "13.86", excerpt: "Isc 13.86 A", confidence: "high" },
    { key: "panelVmp", value: "32.81", excerpt: "Vmp 32.81 V", confidence: "high" },
    { key: "panelImp", value: "13.41", excerpt: "Imp 13.41 A", confidence: "high" },
  ],
};

export function mockNameplate(attachmentId: string | undefined, plateSlot: string): (ParsedItem & { attachmentId?: string; plateSlot?: string })[] {
  if (!attachmentId || !PLATES[attachmentId]) return [];
  return PLATES[attachmentId].map((item) => ({ ...item, attachmentId, plateSlot }));
}

export function mockSignage(sectionId: string, attachmentIds: string[], sampleAttachmentId?: string): SignageAiResult | null {
  if (!sampleAttachmentId || !attachmentIds.includes(sampleAttachmentId)) return null;
  const raw = (signageMock as Record<string, { overall: "correct" | "needs_attention"; summary: string; items: SignageItemResult[] }>)[sectionId];
  if (!raw) return null;
  return { ...raw, provider: "mock" };
}
