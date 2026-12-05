import type { FieldValue } from "@/lib/sheets/types";

/** "U 5 21 Emplacement Crescent, Hamilton Hill WA 6163" → eNotice location fields. Best effort; the tech checks it. */
export function splitAddress(raw: string): { lot?: string; unit?: string; streetNumber?: string; street?: string; suburb?: string; postcode?: string } {
  const one = raw.replace(/\s*\n\s*/g, ", ").replace(/\s+/g, " ").trim();
  const postcode = one.match(/\b(6\d{3})\b\s*$/)?.[1];
  const withoutTail = one.replace(/,?\s*(WA|Western Australia)?\s*6\d{3}\s*$/i, "").replace(/,?\s*WA\s*$/i, "").trim();
  const parts = withoutTail.split(",").map((p) => p.trim()).filter(Boolean);
  let streetPart = parts[0] || "";
  let suburb = parts.length > 1 ? parts[parts.length - 1] : "";
  if (!suburb) {
    // "14 Banksia Court Scarborough" without commas: leave the suburb for the tech.
    suburb = "";
  }
  const out: ReturnType<typeof splitAddress> = { postcode, suburb: suburb || undefined };
  const lot = streetPart.match(/^lot\s+(\w+)\s*,?\s*/i);
  if (lot) {
    out.lot = lot[1];
    streetPart = streetPart.slice(lot[0].length);
  }
  const unit = streetPart.match(/^(?:u(?:nit)?\.?\s*(\w+)\s*,?\s+|(\w+)\s*\/\s*)/i);
  if (unit) {
    out.unit = unit[1] || unit[2];
    streetPart = streetPart.slice(unit[0].length);
  }
  const num = streetPart.match(/^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.+)$/);
  if (num) {
    out.streetNumber = num[1];
    out.street = num[2];
  } else if (streetPart) out.street = streetPart;
  return out;
}

const val = (values: Record<string, FieldValue | undefined>, id: string) => {
  const v = (values[id]?.value || "").trim();
  return v && v !== "na" ? v : "";
};

/** Fields the NOC / ESC can take from the latest Solar Test & Report or test sheet for the same job. */
export function fromTestValues(values: Record<string, FieldValue | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  const qty = Number(val(values, "panelQty"));
  const wp = Number(val(values, "panelWp"));
  const pvKw = qty && wp ? Math.round((qty * wp) / 100) / 10 : 0;
  const invKw = val(values, "inverterKw");
  const invMake = val(values, "inverterMake");
  const batKwh = val(values, "batteryKwh");
  const batMake = val(values, "batteryMake");
  const types = [pvKw || val(values, "panelMake") ? "PV" : "", batKwh || batMake ? "Battery" : ""].filter(Boolean);
  if (types.length) {
    out.generators = "Yes";
    out.genTypes = types.join("; ");
    out.genCount = String(types.length);
  }
  if (pvKw) out.genPvKw = String(pvKw);
  if (batKwh) out.genBatteryKwh = batKwh;
  if (invKw) out.inverterCapacity = invKw;
  const inverterLine = [invMake, val(values, "inverterModel"), val(values, "inverterSerial")].filter(Boolean).join(" - ");
  if (inverterLine) out.inverters = inverterLine;
  const batteryLine = [batMake, val(values, "batteryModel"), val(values, "batterySerial")].filter(Boolean).join(" - ");
  if (batteryLine) out.batteries = batteryLine;
  const backup = val(values, "backupCircuits");
  if (backup) out.altSupplyMode = /^(none|nil|no|n\/a)\b/i.test(backup) ? "No" : "Yes";
  const phases = val(values, "inverterPhases");
  if (phases === "3") out.voltageLevel = "Three Phase 415V";
  else if (phases === "1") out.voltageLevel = "Single Phase 240V";
  const desc = [
    pvKw ? `Installation of ${pvKw}kW array` : "",
    invKw ? `with a ${invKw}kW ${invMake} inverter`.replace(/\s+/g, " ") : "",
    batKwh ? `and ${batKwh}kWh of ${batMake} battery storage` : "",
  ].filter(Boolean);
  if (desc.length) out.workDescription = `${desc.join(", ").replace(", and", " and")}.`;
  if (val(values, "testedAt")) {
    const t = val(values, "testedAt");
    const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    out.dateTested = m ? `${m[3]}/${m[2]}/${m[1]}` : t;
  }
  if (val(values, "defects")) out.defects = val(values, "defects");
  for (const id of ["installerName", "installerLicence", "cecNumber"]) if (val(values, id)) out[id] = val(values, id);
  const result = val(values, "overallResult");
  if (result) out.testOverall = result === "pass" ? "Pass" : result === "fail" ? "Fail" : result;
  return out;
}
