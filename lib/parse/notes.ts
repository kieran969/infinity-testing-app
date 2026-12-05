import { parseMeter, parseNmi, parseSiteIds } from "./site-ids";

export type ParsedItem = {
  key: string;
  value: string;
  excerpt: string;
  confidence: "high" | "medium" | "low";
  /** Read from the ServiceM8 job description rather than a diary note. */
  origin?: "description";
};

/** NMI and meter number from the job description, where Infinity always records them. */
export function descriptionSiteItems(description: string): ParsedItem[] {
  const ids = parseSiteIds(description);
  const out: ParsedItem[] = [];
  if (ids.nmi) out.push({ key: "nmi", value: ids.nmi.value, excerpt: ids.nmi.excerpt, confidence: "high", origin: "description" });
  if (ids.meterNumber) out.push({ key: "meterNumber", value: ids.meterNumber.value, excerpt: ids.meterNumber.excerpt, confidence: "high", origin: "description" });
  return out;
}

const BRANDS = [
  "Fronius",
  "Sungrow",
  "GoodWe",
  "SolarEdge",
  "Huawei",
  "SMA",
  "Growatt",
  "Enphase",
  "Solis",
  "FoxESS",
  "Sigenergy",
  "Delta",
  "Jinko",
  "Trina",
  "LONGi",
  "Longi",
  "Canadian Solar",
  "REC",
  "BYD",
  "Tesla",
  "AlphaESS",
  "Sonnen",
  "Powerwall",
];

function brandOf(text: string): { make: string; model: string } | null {
  const found = BRANDS.find((b) => text.toLowerCase().includes(b.toLowerCase()));
  if (!found) return null;
  const idx = text.toLowerCase().indexOf(found.toLowerCase());
  const model = text.slice(idx + found.length).replace(/^[\s,\-–:]+/, "").replace(/[.,]$/, "").trim();
  return { make: found === "Longi" ? "LONGi" : found === "Powerwall" ? "Tesla" : found, model };
}

function lineOf(text: string, index: number): string {
  const start = text.lastIndexOf("\n", index);
  const end = text.indexOf("\n", index);
  return text.slice(start + 1, end === -1 ? text.length : end).trim();
}

export function parseJobText(text: string): ParsedItem[] {
  const items: ParsedItem[] = [];
  const seen = new Set<string>();
  const add = (key: string, value: string | undefined, excerpt: string, confidence: ParsedItem["confidence"] = "high") => {
    const v = (value || "").trim();
    if (!v || seen.has(key)) return;
    seen.add(key);
    items.push({ key, value: v, excerpt: excerpt.trim(), confidence });
  };

  const nmi = parseNmi(text);
  if (nmi) add("nmi", nmi.value, nmi.excerpt);

  const meter = parseMeter(text);
  if (meter) add("meterNumber", meter.value, meter.excerpt);

  const panels = text.match(/(\d+)\s*[x×]\s+([A-Za-z][^.\n]{0,80}?)\s+(\d{3,4})\s*W(?:att)?(?:\s+panels?)?/i);
  if (panels) {
    const excerpt = lineOf(text, panels.index ?? 0);
    add("panelQty", panels[1], excerpt);
    add("panelWp", panels[3], excerpt);
    const described = panels[2].replace(/\s+panels?$/i, "").trim();
    const brand = brandOf(described);
    if (brand) {
      add("panelMake", brand.make, excerpt);
      add("panelModel", brand.model || described, excerpt);
    } else {
      add("panelModel", described, excerpt, "medium");
    }
  }

  const strings = text.match(/(\d+)\s+strings?\s*\((\d+(?:\s*\+\s*\d+)+)\)/i);
  if (strings) {
    const excerpt = lineOf(text, strings.index ?? 0);
    add("stringCount", strings[1], excerpt);
    const layout = strings[2].replace(/\s+/g, "");
    add("stringLayout", layout, excerpt);
    layout.split("+").forEach((count, i) => add(`s${i + 1}.moduleCount`, count, excerpt));
  }

  const size = text.match(/\b(\d+(?:\.\d+)?)\s*kW\s+(?:solar|pv|system)\b/i);
  if (size) add("systemKw", size[1], lineOf(text, size.index ?? 0));

  const inverterLine = text.match(/Inverter:\s*([^\n]+)/i);
  if (inverterLine) {
    const excerpt = inverterLine[1].trim();
    const brand = brandOf(excerpt);
    if (brand) {
      add("inverterMake", brand.make, excerpt);
      const model = brand.model.split(",")[0].trim();
      add("inverterModel", model, excerpt);
    }
    const kw = excerpt.match(/(\d+(?:\.\d+)?)\s*kW/i);
    if (kw) add("inverterKw", kw[1], excerpt);
    if (/single[-\s]?phase/i.test(excerpt)) add("inverterPhases", "1", excerpt);
    if (/three[-\s]?phase|3[-\s]?phase/i.test(excerpt)) add("inverterPhases", "3", excerpt);
  }
  if (!seen.has("inverterPhases")) {
    if (/single[-\s]?phase/i.test(text)) add("inverterPhases", "1", lineOf(text, text.search(/single[-\s]?phase/i)));
    else if (/three[-\s]?phase|3[-\s]?phase/i.test(text)) add("inverterPhases", "3", lineOf(text, text.search(/three[-\s]?phase|3[-\s]?phase/i)));
  }

  const batteryLine = text.match(/Battery:\s*([^\n]+)/i);
  if (batteryLine) {
    const excerpt = batteryLine[1].trim();
    const brand = brandOf(excerpt);
    if (brand) {
      add("batteryMake", brand.make, excerpt);
      add("batteryModel", brand.model.split(",")[0].trim(), excerpt);
    }
    const kwh = excerpt.match(/(\d+(?:\.\d+)?)\s*kWh/i);
    if (kwh) add("batteryKwh", kwh[1], excerpt);
  }

  const exp = text.match(/export limit(?:\s+set)?[:\s]+(\d+(?:\.\d+)?)\s*kW/i);
  if (exp) {
    add("exportSetKw", exp[1], lineOf(text, exp.index ?? 0));
    add("exportApprovedKw", exp[1], lineOf(text, exp.index ?? 0), "medium");
  }

  const lic = text.match(/(?:installer\s+)?licence[:\s]+([A-Z]{1,3}\d{4,8})/i);
  if (lic) add("installerLicence", lic[1].toUpperCase(), lineOf(text, lic.index ?? 0));

  const cec = text.match(/CEC(?:\s+accreditation)?[:\s]+([A-Z]-?\d{4,8})/i);
  if (cec) add("cecNumber", cec[1].toUpperCase(), lineOf(text, cec.index ?? 0));

  const name = text.match(/(?:electrician|tech(?:nician)?)(?:[ \t]+on site)?:[ \t]*([A-Za-z]+(?:[ \t]+[A-Za-z]+)+)/i);
  if (name) add("installerName", name[1], lineOf(text, name.index ?? 0));

  const region = text.match(/Australia\s+([ABC])\b/);
  if (region) add("region", `Australia ${region[1]}`, lineOf(text, region.index ?? 0));

  const fw = text.match(/Firmware\s+([A-Za-z0-9][A-Za-z0-9.\-]*)/);
  if (fw) add("firmware", fw[1], lineOf(text, fw.index ?? 0));

  const soc = text.match(/\bSOC\s+([0-9]+(?:\.[0-9]+)?)\s*%/i);
  if (soc) add("socPercent", soc[1], lineOf(text, soc.index ?? 0));

  const anti = text.match(/Anti-islanding disconnect\s+([0-9]+(?:\.[0-9]+)?)\s*ms/i);
  if (anti) add("antiIslandMs", anti[1], lineOf(text, anti.index ?? 0));

  const sw = text.match(/Switchover\s+([0-9]+(?:\.[0-9]+)?)\s*ms/i);
  if (sw) add("switchoverMs", sw[1], lineOf(text, sw.index ?? 0));

  const neutral = text.match(/Neutral continuity\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (neutral) add("neutralContinuityOhms", neutral[1], lineOf(text, neutral.index ?? 0));

  const men = text.match(/MEN link\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (men) add("menContinuityOhms", men[1], lineOf(text, men.index ?? 0));

  const mainEarth = text.match(/Main earth\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (mainEarth) add("mainEarthOhms", mainEarth[1], lineOf(text, mainEarth.index ?? 0));

  const bonding = text.match(/Bonding\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (bonding) add("bondingOhms", bonding[1], lineOf(text, bonding.index ?? 0));

  const pe = text.match(/PE continuity\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (pe) add("peContinuityOhms", pe[1], lineOf(text, pe.index ?? 0));

  const frame = text.match(/Array frame\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (frame) add("arrayFrameOhms", frame[1], lineOf(text, frame.index ?? 0));

  const acIr = text.match(/AC IR\s+([0-9]+(?:\.[0-9]+)?)\s*M(?:Ω|ohm)/i);
  if (acIr) add("acIrMohm", acIr[1], lineOf(text, acIr.index ?? 0));

  const acIrV = text.match(/AC IR\s+[0-9.]+\s*M(?:Ω|ohm)\s+at\s+(250|500|1000)\s*V/i);
  if (acIrV) add("acIrTestVoltage", `${acIrV[1]} V`, lineOf(text, acIrV.index ?? 0));

  const zs = text.match(/\bZs\s+([0-9]+(?:\.[0-9]+)?)\s*ohm/i);
  if (zs) add("zsOhms", zs[1], lineOf(text, zs.index ?? 0));

  const rcd = text.match(/RCD\s+([0-9]+)\s*mA(?:\s+type\s+([A-Z]))?(?:,\s*trip\s+([0-9]+(?:\.[0-9]+)?)\s*ms)?/i);
  if (rcd) {
    const excerpt = lineOf(text, rcd.index ?? 0);
    add("rcdRating", `${rcd[1]} mA`, excerpt);
    if (rcd[2]) add("rcdType", rcd[2].toUpperCase(), excerpt);
    if (rcd[3]) add("rcdTripMs", rcd[3], excerpt);
  }
  if (/push-button pass/i.test(text)) add("rcdButton", "pass", lineOf(text, text.search(/push-button pass/i)));
  if (/monitoring online/i.test(text)) add("monitoringPass", "pass", lineOf(text, text.search(/monitoring online/i)));

  const backup = text.match(/Backup circuits:\s*([^\n]+)/i);
  if (backup) add("backupCircuits", backup[1].trim().replace(/\.$/, ""), lineOf(text, backup.index ?? 0));

  const stringRe = /String\s+(\d+)\s+polarity\s+(pass|fail)[^\n]*?Voc\s+([0-9.]+)\s*V[^\n]*?Isc\s+([0-9.]+)\s*A[^\n]*?IR\+\s+([0-9.]+)\s*M(?:Ω|ohm)[^\n]*?IR[−\-]\s+([0-9.]+)\s*M(?:Ω|ohm)/gi;
  let m: RegExpExecArray | null;
  while ((m = stringRe.exec(text))) {
    const excerpt = lineOf(text, m.index);
    const n = m[1];
    add(`s${n}.polarity`, m[2].toLowerCase(), excerpt);
    add(`s${n}.vocMeasured`, m[3], excerpt);
    add(`s${n}.currentKind`, "Isc", excerpt);
    add(`s${n}.iscMeasured`, m[4], excerpt);
    add(`s${n}.irPos`, m[5], excerpt);
    add(`s${n}.irNeg`, m[6], excerpt);
  }
  if (/test\s+500\s*V/i.test(text)) {
    const excerpt = lineOf(text, text.search(/test\s+500\s*V/i));
    const count = Number(items.find((i) => i.key === "stringCount")?.value || "0");
    for (let i = 1; i <= count; i++) add(`s${i}.irVoltage`, "500 V", excerpt);
  }

  return items;
}
