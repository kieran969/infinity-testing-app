import type { FieldValue } from "./types";

/**
 * Values the app can calculate from data plate (or datasheet) figures.
 * Never produces a measured reading. Every output is marked "Calculated from data plate" and stays editable.
 */

/** Perth design temperatures for AS/NZS 5033 voltage checks. Coldest cell ≈ lowest expected ambient at sunrise. */
export const PV_COLDEST_CELL_C = 0;
/** Hot roof-mounted cell temperature for the MPPT minimum check (module 98th-percentile operating temperature). */
export const PV_HOTTEST_CELL_C = 70;
export const VOC_TOLERANCE_PERCENT = 5;
export const DC_AC_RATIO_FLAG = 1.33;

type Values = Record<string, FieldValue | undefined>;
export type Derived = { value: string; excerpt: string; confidence: "high" | "medium" };

function num(values: Values, id: string): number | null {
  const raw = values[id]?.value;
  if (raw == null || raw === "" || raw === "na") return null;
  const n = Number(String(raw).replace(/[^0-9.+-eE]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function round(n: number, dp = 1): string {
  return n.toFixed(dp).replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
}

function stringCount(values: Values): number {
  const n = num(values, "stringCount");
  return n && n >= 1 ? Math.min(12, Math.floor(n)) : 0;
}

/** Module counts per string: from each string's entry, else from a layout like "10+9". */
export function modulesPerString(values: Values): number[] {
  const count = stringCount(values);
  const fromLayout = (values.stringLayout?.value || "")
    .split(/[+,/x ]+/)
    .map((p) => Number(p))
    .filter((n) => Number.isFinite(n) && n > 0);
  const out: number[] = [];
  for (let i = 1; i <= Math.max(count, fromLayout.length); i++) {
    const m = num(values, `s${i}.moduleCount`) ?? fromLayout[i - 1] ?? null;
    if (m && m > 0) out.push(m);
  }
  return out;
}

export function deriveValues(values: Values): Record<string, Derived> {
  const out: Record<string, Derived> = {};
  const voc = num(values, "panelVoc");
  const isc = num(values, "panelIsc");
  const vmp = num(values, "panelVmp");
  const wp = num(values, "panelWp");
  const qty = num(values, "panelQty");
  const beta = num(values, "panelVocTempCoeff"); // %/°C, negative
  const invKw = num(values, "inverterKw");
  const count = stringCount(values);
  const layout = (values.stringLayout?.value || "")
    .split(/[+,/x ]+/)
    .map((p) => Number(p))
    .filter((n) => Number.isFinite(n) && n > 0);

  for (let i = 1; i <= count; i++) {
    const mods = num(values, `s${i}.moduleCount`) ?? layout[i - 1] ?? null;
    if (voc && mods) {
      const stc = voc * mods;
      const cell = num(values, `s${i}.cellTempC`);
      if (cell != null && beta != null) {
        const corrected = stc * (1 + (beta / 100) * (cell - 25));
        out[`s${i}.vocExpected`] = {
          value: round(corrected, 1),
          confidence: "high",
          excerpt: `${voc} V × ${mods} modules = ${round(stc, 1)} V at 25 °C, corrected to ${cell} °C with β ${beta} %/°C. Measured Voc should be within ±${VOC_TOLERANCE_PERCENT}%.`,
        };
      } else {
        out[`s${i}.vocExpected`] = {
          value: round(stc, 1),
          confidence: "medium",
          excerpt: `${voc} V × ${mods} modules = ${round(stc, 1)} V at STC (25 °C). Not temperature-corrected${beta == null ? " (no Voc temperature coefficient yet)" : " (enter the cell temperature to correct it)"}. Measured Voc should be within ±${VOC_TOLERANCE_PERCENT}%.`,
        };
      }
    }
    if (isc) {
      out[`s${i}.iscExpected`] = {
        value: round(isc, 2),
        confidence: "high",
        excerpt: `Plate Isc ${isc} A per string (one string per input). Readings over ${round(isc * 1.25, 2)} A (1.25 × Isc) are flagged.`,
      };
    }
  }

  if (wp && qty) {
    const kwp = (wp * qty) / 1000;
    out.arrayKwp = { value: round(kwp, 3), confidence: "high", excerpt: `${wp} W × ${qty} panels = ${round(kwp, 3)} kWp.` };
    if (invKw) {
      const ratio = kwp / invKw;
      out.dcAcRatio = {
        value: round(ratio, 2),
        confidence: "high",
        excerpt: `${round(kwp, 3)} kWp ÷ ${invKw} kW = ${round(ratio, 2)}. Flagged above ${DC_AC_RATIO_FLAG}.`,
      };
    }
  }

  const mods = modulesPerString(values);
  if (voc && beta != null && mods.length) {
    const longest = Math.max(...mods);
    const factor = 1 + (Math.abs(beta) / 100) * (25 - PV_COLDEST_CELL_C);
    const v = voc * longest * factor;
    out.vocColdMax = {
      value: round(v, 1),
      confidence: "high",
      excerpt: `${voc} V × ${longest} modules × (1 + ${Math.abs(beta)}% × ${25 - PV_COLDEST_CELL_C} °C) = ${round(v, 1)} V at ${PV_COLDEST_CELL_C} °C (Perth design minimum).`,
    };
  }
  if (vmp && beta != null && mods.length) {
    const shortest = Math.min(...mods);
    const v = vmp * shortest * (1 + (beta / 100) * (PV_HOTTEST_CELL_C - 25));
    out.vmpHotMin = {
      value: round(v, 1),
      confidence: "medium",
      excerpt: `${vmp} V × ${shortest} modules at ${PV_HOTTEST_CELL_C} °C cell = ${round(v, 1)} V. Approximate: uses the Voc coefficient for Vmp.`,
    };
  }
  if (isc) {
    out.stringIscMax = { value: round(isc * 1.25, 2), confidence: "high", excerpt: `1.25 × ${isc} A = ${round(isc * 1.25, 2)} A per string.` };
  }

  // Pass/fail suggestions from the calculations above. Never confirmed for the tech.
  const maxDc = num(values, "inverterMaxDcV");
  const vCold = out.vocColdMax ? Number(out.vocColdMax.value) : null;
  if (vCold != null && maxDc) {
    out.vocColdOk = {
      value: vCold <= maxDc ? "pass" : "fail",
      confidence: "medium",
      excerpt: `Calculated ${vCold} V vs inverter max ${maxDc} V. Also check the cable and isolator ratings before confirming.`,
    };
  }
  const mpptMin = num(values, "inverterMpptMinV");
  const mpptMax = num(values, "inverterMpptMaxV");
  const vHot = out.vmpHotMin ? Number(out.vmpHotMin.value) : null;
  if (vHot != null && vCold != null && mpptMin && mpptMax) {
    const ok = vHot >= mpptMin && vCold <= mpptMax;
    out.mpptWindowPass = {
      value: ok ? "pass" : "fail",
      confidence: "medium",
      excerpt: `Hot Vmp ${vHot} V and cold Voc ${vCold} V vs MPPT ${mpptMin}–${mpptMax} V. Confirm with the inverter instructions.`,
    };
  }
  return out;
}

export type Limits = { min?: number; max?: number; minLabel?: string; maxLabel?: string; expected?: number; tolerance?: number };

function base(fieldId: string): string {
  return fieldId.replace(/^s\d+\./, "");
}

/** Limits that come from other values on the sheet (plate ratings, calculated expectations). */
export function dynamicLimits(id: string, values: Values): Limits | null {
  const field = base(id);
  const prefix = id.startsWith("s") && id.includes(".") ? id.slice(0, id.indexOf(".") + 1) : "";
  const isc = num(values, "panelIsc");
  switch (field) {
    case "vocMeasured": {
      const exp = num(values, `${prefix}vocExpected`);
      return exp ? { expected: exp, tolerance: VOC_TOLERANCE_PERCENT } : null;
    }
    case "iscMeasured": {
      const limits: Limits = {};
      if (isc) {
        limits.expected = isc;
        limits.max = Number((isc * 1.25).toFixed(2));
        limits.maxLabel = "1.25 × plate Isc";
      }
      const invIsc = num(values, "inverterMaxIscA");
      if (invIsc && (limits.max == null || invIsc < limits.max)) {
        limits.max = invIsc;
        limits.maxLabel = "inverter max Isc per MPPT";
      }
      return limits.max != null ? limits : null;
    }
    case "vocColdMax": {
      const v = num(values, "inverterMaxDcV");
      return v ? { max: v, maxLabel: "inverter max DC input" } : null;
    }
    case "vmpHotMin": {
      const v = num(values, "inverterMpptMinV");
      return v ? { min: v, minLabel: "MPPT minimum" } : null;
    }
    case "stringIscMax": {
      const v = num(values, "inverterMaxIscA");
      return v ? { max: v, maxLabel: "inverter max Isc per MPPT" } : null;
    }
    case "exportSetKw": {
      const v = num(values, "exportApprovedKw");
      return v != null ? { max: v, maxLabel: "approved export limit" } : null;
    }
    case "batteryDcVoltageMeasured": {
      const lo = num(values, "batteryVoltageMin");
      const hi = num(values, "batteryVoltageMax");
      if (lo == null && hi == null) return null;
      return { min: lo ?? undefined, max: hi ?? undefined, minLabel: "battery minimum", maxLabel: "battery maximum" };
    }
    default:
      return null;
  }
}

/** One line for the field card, e.g. "Expected 412 V ±5%" or "Limit ≤ 1000 V (inverter max DC input)". */
export function limitText(limits: Limits | null, unit = ""): string {
  if (!limits) return "";
  const u = unit ? ` ${unit}` : "";
  const parts: string[] = [];
  if (limits.expected != null && limits.tolerance != null) parts.push(`Expected ${limits.expected}${u} ±${limits.tolerance}%`);
  else if (limits.expected != null) parts.push(`Plate ${limits.expected}${u}`);
  if (limits.min != null && limits.max != null) parts.push(`limit ${limits.min}–${limits.max}${u}`);
  else if (limits.max != null) parts.push(`limit ≤ ${limits.max}${u}${limits.maxLabel ? ` (${limits.maxLabel})` : ""}`);
  else if (limits.min != null) parts.push(`limit ≥ ${limits.min}${u}${limits.minLabel ? ` (${limits.minLabel})` : ""}`);
  const text = parts.join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

export function limitWarning(limits: Limits | null, raw: string, unit = ""): string | null {
  if (!limits || raw.trim() === "" || raw === "na") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const u = unit ? ` ${unit}` : "";
  if (limits.max != null && n > limits.max) return `Out of range: ${raw}${u}, over ${limits.max}${u}${limits.maxLabel ? ` (${limits.maxLabel})` : ""}`;
  if (limits.min != null && n < limits.min) return `Out of range: ${raw}${u}, under ${limits.min}${u}${limits.minLabel ? ` (${limits.minLabel})` : ""}`;
  if (limits.expected != null && limits.tolerance != null && limits.expected !== 0) {
    const diff = (Math.abs(n - limits.expected) / Math.abs(limits.expected)) * 100;
    if (diff > limits.tolerance) return `Out of range: ${raw}${u}, ${diff.toFixed(1)}% from expected ${limits.expected}${u} (limit ±${limits.tolerance}%)`;
  }
  return null;
}

/** Machine-filled values (photo, document, datasheet, note, calculation) that the tech has not typed over or confirmed. */
export function isUntouchedMachineValue(v: FieldValue | undefined): boolean {
  if (!v || !v.source || v.confirmed) return false;
  if (v.source.kind === "device" || v.source.kind === "job" || v.source.kind === "company") return false;
  if (v.source.calcValue != null && v.source.calcValue !== v.value) return false;
  if (v.source.filledValue != null && v.source.filledValue !== v.value) return false;
  return true;
}

/** Applies calculated values without touching anything the tech typed or confirmed. */
export function applyDerived(values: Values): { values: Values; changed: string[] } {
  const derived = deriveValues(values);
  const next: Values = { ...values };
  const changed: string[] = [];
  for (const [id, d] of Object.entries(derived)) {
    const cur = next[id];
    const empty = !cur || cur.value === "";
    const ownCalc = cur?.source?.kind === "calculated" && !cur.confirmed && (cur.source.calcValue == null || cur.source.calcValue === cur.value);
    if (!empty && !ownCalc) continue;
    if (!empty && cur!.value === d.value && cur!.source?.excerpt === d.excerpt) continue;
    next[id] = {
      ...(cur || {}),
      value: d.value,
      confirmed: false,
      source: { kind: "calculated", label: "Calculated from data plate", excerpt: d.excerpt, confidence: d.confidence, calcValue: d.value },
    };
    changed.push(id);
  }
  // Drop stale calculations whose inputs were cleared.
  for (const [id, cur] of Object.entries(values)) {
    if (derived[id] || !cur || cur.source?.kind !== "calculated" || cur.confirmed) continue;
    if (cur.source.calcValue == null || cur.source.calcValue !== cur.value) continue;
    delete next[id];
    changed.push(id);
  }
  return { values: next, changed };
}
