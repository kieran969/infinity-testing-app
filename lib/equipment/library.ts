import library from "@/config/equipment.json";

export type EquipmentKind = "panel" | "inverter" | "battery";

type Entry = {
  kind: EquipmentKind;
  make: string;
  model: string;
  aliases?: string[];
  source: string;
  perModule?: boolean;
  fields: Record<string, string>;
  bank?: Record<string, Record<string, string>>;
};

const models = (library as unknown as { models: Entry[] }).models;

function key(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Finds a datasheet entry whose model (or alias) appears in the given model text. */
export function findEquipment(kind: EquipmentKind, modelText: string): Entry | null {
  const k = key(modelText || "");
  if (k.length < 4) return null;
  for (const entry of models) {
    if (entry.kind !== kind) continue;
    for (const name of [entry.model, ...(entry.aliases || [])]) {
      const n = key(name);
      if (n && (k.includes(n) || (n.includes(k) && k.length >= 8))) return entry;
    }
  }
  return null;
}

export type DatasheetValue = { key: string; value: string; excerpt: string; model: string; source: string };

/** Sheet values from the datasheet. Battery totals scale with the module count when it is known. */
export function datasheetValues(kind: EquipmentKind, modelText: string, moduleCount?: number): DatasheetValue[] {
  const entry = findEquipment(kind, modelText);
  if (!entry) return [];
  const out: DatasheetValue[] = [];
  const add = (k: string, value: string, why: string) =>
    out.push({ key: k, value, model: entry.model, source: entry.source, excerpt: `${entry.make} ${entry.model} datasheet: ${why}` });
  for (const [k, v] of Object.entries(entry.fields)) {
    if (k === "batteryKwhPerModule") {
      if (moduleCount && moduleCount > 0) {
        const total = (Number(v) * moduleCount).toFixed(2).replace(/\.?0+$/, "");
        add("batteryKwh", total, `${v} kWh × ${moduleCount} modules`);
      }
      continue;
    }
    if (entry.bank?.[k] && moduleCount && moduleCount > 0) {
      const table = entry.bank[k];
      add(k, table[String(moduleCount)] || table.default || v, `${k.includes("Discharge") ? "discharge" : "charge"} limit for ${moduleCount} modules`);
      continue;
    }
    if (entry.bank?.[k]) continue; // bank-dependent and module count unknown: do not guess
    add(k, v, "check it against the data plate");
  }
  return out;
}
