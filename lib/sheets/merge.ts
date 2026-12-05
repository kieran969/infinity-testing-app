import { datasheetValues, type EquipmentKind } from "@/lib/equipment/library";
import { applyDerived, isUntouchedMachineValue } from "./derive";
import type { FieldValue } from "./types";
import type { ScanField } from "@/lib/vision/scan";

type Values = Record<string, FieldValue | undefined>;
type Source = NonNullable<FieldValue["source"]>;

const SLOT_LABEL: Record<string, string> = { inverter: "inverter data plate", battery: "battery data plate", panel: "panel data plate" };

/** Higher wins when two machine sources disagree. Typed or confirmed values are never replaced. */
export function sourceRank(source: Source | undefined): number {
  if (!source) return 0;
  switch (source.kind) {
    case "photo":
      return source.confidence === "low" ? 4 : 6;
    case "document":
      return 5;
    case "note":
      return 3;
    case "datasheet":
      return 2;
    case "calculated":
      return 1;
    default:
      return 0;
  }
}

/** Sets a machine value only on an empty field, or over an untouched machine value from a weaker source. */
export function offerValue(values: Values, id: string, value: string, source: Source): boolean {
  const cur = values[id];
  const empty = !cur || (cur.value ?? "") === "";
  if (!empty) {
    if (!isUntouchedMachineValue(cur)) return false;
    if (cur!.value === value) return false;
    const curRank = sourceRank(cur!.source);
    const newRank = sourceRank(source);
    // A datasheet value refreshes (e.g. battery kWh when the module count changes); otherwise only a stronger source wins.
    const refresh = curRank === newRank && source.kind === "datasheet" && cur!.source?.kind === "datasheet";
    if (curRank > newRank || (curRank === newRank && !refresh)) return false;
  }
  values[id] = { ...(cur || {}), value, confirmed: false, source: { ...source, filledValue: value } };
  return true;
}

export function scanSource(f: ScanField): Source {
  if (f.kind === "photo") {
    return {
      kind: "photo",
      label: `From ServiceM8 photo · ${SLOT_LABEL[f.plateSlot || ""] || "data plate"}`,
      excerpt: f.excerpt,
      confidence: f.confidence,
      attachmentId: f.attachmentId,
      plateSlot: f.plateSlot,
    };
  }
  return { kind: "document", label: `From ServiceM8 document · ${f.documentName || "job file"}`, excerpt: f.excerpt, confidence: f.confidence };
}

const compact = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Fronius" + "Fronius GEN24" reads as "Fronius GEN24". */
export function makeModel(make: string, model: string): string {
  if (make && model && compact(model).startsWith(compact(make))) return model;
  return [make, model].filter(Boolean).join(" ");
}

function sameName(a: string, b: string): boolean {
  const x = compact(a);
  const y = compact(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

/**
 * Plate photos win. If a plate photo names different equipment from the job documents (e.g. a design for an upgrade
 * on a service job), the documents probably describe another system, so none of their values are used.
 */
export function reconcileScan(photoFields: ScanField[], docFields: ScanField[]): { fields: ScanField[]; conflict: string } {
  const conflicts: string[] = [];
  for (const kind of ["inverter", "battery", "panel"]) {
    const get = (list: ScanField[], key: string) => list.find((f) => f.key === `${kind}${key}`)?.value || "";
    const pModel = get(photoFields, "Model");
    const pMake = get(photoFields, "Make");
    const dModel = get(docFields, "Model");
    const dMake = get(docFields, "Make");
    if (!(pModel || pMake) || !(dModel || dMake)) continue;
    const clash = pModel && dModel ? !sameName(pModel, dModel) : pMake && dMake ? !sameName(pMake, dMake) : false;
    if (clash) conflicts.push(`${kind} plate ${makeModel(pMake, pModel)} vs documents ${makeModel(dMake, dModel)}`);
  }
  if (conflicts.length) return { fields: photoFields, conflict: `Job documents describe different equipment (${conflicts.join("; ")}), so only the plate photos were used.` };
  return { fields: [...photoFields, ...docFields], conflict: "" };
}

export function mergeScanFields(values: Values, fields: ScanField[]): { values: Values; changed: string[] } {
  const next: Values = { ...values };
  const changed: string[] = [];
  // Photos first so a readable plate beats the paperwork.
  const ordered = [...fields].sort((a, b) => sourceRank(scanSource(b)) - sourceRank(scanSource(a)));
  for (const f of ordered) {
    if (offerValue(next, f.key, f.value, scanSource(f))) changed.push(f.key);
  }
  return { values: next, changed };
}

const MODEL_FIELD: Record<EquipmentKind, string> = { panel: "panelModel", inverter: "inverterModel", battery: "batteryModel" };

/** Fills plate ratings from the equipment library once a model is known (typed, read or from documents). */
export function applyDatasheet(values: Values): { values: Values; changed: string[] } {
  const next: Values = { ...values };
  const changed: string[] = [];
  for (const kind of ["panel", "inverter", "battery"] as EquipmentKind[]) {
    const model = `${values[kind === "panel" ? "panelMake" : kind === "inverter" ? "inverterMake" : "batteryMake"]?.value || ""} ${values[MODEL_FIELD[kind]]?.value || ""}`.trim();
    if (!values[MODEL_FIELD[kind]]?.value) continue;
    const modules = Number(values.batteryModuleCount?.value || "");
    for (const d of datasheetValues(kind, model, Number.isFinite(modules) && modules > 0 ? modules : undefined)) {
      const ok = offerValue(next, d.key, d.value, {
        kind: "datasheet",
        label: `From datasheet · ${d.model}`,
        excerpt: d.excerpt,
        confidence: "medium",
        url: d.source,
      });
      if (ok) changed.push(d.key);
    }
  }
  return { values: next, changed };
}

/** Datasheet ratings, then every calculated test value. Safe to call on every change. */
export function enrichValues(values: Values): { values: Values; changed: string[] } {
  const a = applyDatasheet(values);
  const b = applyDerived(a.values);
  return { values: b.values, changed: [...a.changed, ...b.changed] };
}
