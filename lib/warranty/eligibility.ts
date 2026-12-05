import { brandFor, type EvidenceKey, type WarrantyBrand } from "@/config/warranty/brands";
import type { FieldValue } from "@/lib/sheets/types";

type Values = Record<string, FieldValue | undefined>;

export type Eligibility = "in_warranty" | "expired" | "unknown" | "not_our_install" | "external_fault";

export type EligibilityResult = {
  eligibility: Eligibility;
  brand?: WarrantyBrand;
  /** Plain line for the PDF, the note and the banner. */
  summary: string;
  termYears: number | null;
  termNote: string;
  /** yyyy-mm-dd the warranty ends (install date + term). */
  expiresOn?: string;
  /** "1 yr 3 mths left". */
  remaining?: string;
  /** yyyy-mm-dd the brand's claim window closes (failure date + window). */
  claimDeadline?: string;
  claimWindowPassed?: boolean;
  warnings: string[];
  hints: string[];
};

export const v = (values: Values, id: string) => {
  const raw = (values[id]?.value || "").trim();
  return raw === "na" ? "" : raw;
};

/** dd/mm/yyyy, d/m/yy or yyyy-mm-dd(Thh:mm) → yyyy-mm-dd, else "". */
export function isoFromAu(raw: string | undefined): string {
  const t = (raw || "").trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return valid(`${m[1]}-${m[2]}-${m[3]}`);
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (!m) return "";
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return valid(`${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`);
}

function valid(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? "" : iso;
}

export function auFromIso(iso: string | undefined): string {
  const m = (iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : "";
}

function addYears(iso: string, years: number): string {
  const [y, mo, d] = iso.split("-").map(Number);
  const out = new Date(Date.UTC(y + years, mo - 1, d));
  return out.toISOString().slice(0, 10);
}

function addDaysIso(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

function monthsBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

function left(fromIso: string, toIso: string): string {
  const months = Math.max(0, monthsBetween(fromIso, toIso));
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [y ? `${y} yr${y === 1 ? "" : "s"}` : "", m ? `${m} mth${m === 1 ? "" : "s"}` : ""].filter(Boolean);
  return parts.length ? `${parts.join(" ")} left` : "under 1 mth left";
}

/** The make / model / serial of the item being claimed, by the faulty item picked. */
export function claimedItem(values: Values): { type: string; make: string; model: string; serial: string } {
  const type = v(values, "faultyItem") || "Inverter";
  if (type === "Battery") return { type, make: v(values, "batteryMake"), model: v(values, "batteryModel"), serial: v(values, "batterySerial") };
  if (type === "Inverter" || type === "Microinverter(s)") return { type, make: v(values, "inverterMake"), model: v(values, "inverterModel"), serial: v(values, "inverterSerial") };
  return { type, make: v(values, "itemMake") || v(values, "inverterMake"), model: v(values, "itemModel"), serial: v(values, "itemSerial") };
}

/** Term for the brand and model, with the registration / activation rules from the spec. */
function termFor(brand: WarrantyBrand, values: Values, item: ReturnType<typeof claimedItem>, installIso: string): { years: number | null; note: string; hints: string[] } {
  const hints: string[] = [];
  const registered = v(values, "registered");
  const model = item.model.toUpperCase();
  switch (brand.key) {
    case "goodwe": {
      const longModel = /\bGT\b|ES\s*G2|\bESA\b|ET.*?(1[5-9]|[2-9]\d)\s*K/.test(model);
      if (longModel) return { years: 10, note: "GoodWe 10 years (GT / ES G2 / ET 15K+ / ESA)", hints };
      if (registered === "Yes" && /SEMS/i.test(v(values, "monitoring"))) return { years: 10, note: "GoodWe 10 years (registered and SEMS-connected)", hints };
      if (registered !== "Yes") hints.push("Not registered with GoodWe: register it on SEMS now; registered + SEMS-connected units get 10 years.");
      return { years: 5, note: "GoodWe 5 years standard", hints };
    }
    case "solis": {
      if (registered === "Yes" && /SolisCloud/i.test(v(values, "monitoring")) && installIso >= "2024-01-01") return { years: 10, note: "Solis 5 + 5 years (registered on SolisCloud, bought on/after 1 Jan 2024)", hints };
      if (registered !== "Yes") hints.push("Not registered with Solis: register on SolisCloud now (+5 years for units bought on/after 1 Jan 2024).");
      return { years: 5, note: "Solis 5 years", hints };
    }
    case "solaredge":
      return item.type === "Optimiser" ? { years: 25, note: "SolarEdge optimisers 25 years", hints } : { years: 12, note: "SolarEdge inverter 12 years", hints };
    case "enphase":
      if (/IQ\s*8/.test(model) && installIso >= "2024-10-01") return { years: 25, note: "Enphase IQ8 25 years (activated on/after 1 Oct 2024)", hints };
      return { years: 15, note: "Enphase 15 years", hints };
    case "fronius":
      hints.push("Fronius: labour is covered in years 1-5 only (Warranty Plus).");
      return { years: brand.termYears, note: "Fronius 5 + 5 years", hints };
    default:
      return { years: brand.termYears, note: brand.termYears ? `${brand.name} ${brand.termYears} years` : `${brand.name} term TBD`, hints };
  }
}

/** Evidence the brand asks for (spec 1.3), plus proof of purchase when it isn't our install. */
export function requiredEvidence(values: Values): Set<EvidenceKey> {
  const out = new Set<EvidenceKey>(brandFor(claimedItem(values).make)?.evidence || []);
  if (v(values, "installer") && v(values, "installer") !== "Infinity") out.add("proofOfPurchase");
  return out;
}

export function eligibilityFor(values: Values, today: string): EligibilityResult {
  const item = claimedItem(values);
  const brand = brandFor(item.make);
  const installIso = isoFromAu(v(values, "installDate"));
  const failureIso = isoFromAu(v(values, "failureDate"));
  const warnings: string[] = [];
  const hints: string[] = [];
  let termYears: number | null = null;
  let termNote = brand ? brand.termText : item.make ? `${item.make}: not in the brand table` : "No make yet";
  let expiresOn: string | undefined;
  let remaining: string | undefined;
  let base: Eligibility = "unknown";
  if (brand) {
    const term = termFor(brand, values, item, installIso);
    termYears = term.years;
    termNote = term.note;
    hints.push(...term.hints);
    if (brand.preApproval) warnings.push(`${brand.name} needs an RMA / written approval first: do not swap from van stock without an RMA.`);
  }
  if (termYears && installIso) {
    expiresOn = addYears(installIso, termYears);
    if (expiresOn >= today) {
      base = "in_warranty";
      remaining = left(today, expiresOn);
    } else base = "expired";
  }
  let claimDeadline: string | undefined;
  let claimWindowPassed: boolean | undefined;
  if (brand?.claimWindowDays && failureIso) {
    claimDeadline = addDaysIso(failureIso, brand.claimWindowDays);
    claimWindowPassed = claimDeadline < today;
    if (claimWindowPassed) warnings.push(`${brand.name} claim window passed on ${auFromIso(claimDeadline)} (${brand.claimWindowText}) Lodge today and explain the delay.`);
  }
  const external = v(values, "externalCause") === "Yes";
  const notOurs = v(values, "installer") === "Another installer" && !values["photo.proof"]?.photoDataUrl;
  if (notOurs) warnings.push("Not our install: client-paid unless the manufacturer accepts. Collect proof of purchase.");
  if (external) warnings.push("Likely not a warranty fault (external cause). It still saves, as a paid service outcome.");
  const eligibility: Eligibility = external ? "external_fault" : notOurs ? "not_our_install" : base;
  let summary: string;
  if (eligibility === "external_fault") summary = "Likely not a warranty fault (external cause)";
  else if (eligibility === "not_our_install") summary = "Not our install, no proof of purchase: client-paid unless the manufacturer accepts";
  else if (base === "in_warranty") summary = `In warranty (${remaining})`;
  else if (base === "expired") summary = `Expired on ${auFromIso(expiresOn)}`;
  else if (!installIso) summary = "Unknown: needs the install date";
  else if (!brand) summary = item.make ? `Unknown: ${item.make} is not in the brand table` : "Unknown: needs the make";
  else summary = `Unknown: ${brand.name} warranty term TBD`;
  if (base === "in_warranty" && eligibility !== "in_warranty") summary += `; term ${remaining}`;
  return { eligibility, brand, summary, termYears, termNote, expiresOn, remaining, claimDeadline, claimWindowPassed, warnings, hints };
}
