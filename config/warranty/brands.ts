/**
 * Warranty brand matrix: who lodges, what evidence each manufacturer asks for, claim windows and terms.
 * Read from the manufacturers' own AU pages on 5 Dec 2026 (spec section 1.3 / 1.4). the office can change
 * this file without touching the form: required evidence, banners and the eligibility check all read from here.
 * Terms marked `termYears: null` are TBD: add them from each brand's AU warranty PDF.
 */

export type EvidenceKey =
  /** Proof of purchase / install (invoice, COES/ESC, warranty certificate). */
  | "proofOfPurchase"
  /** Firmware version text + photo of the about/status screen. */
  | "firmware"
  /** Wiring/terminals with the covers off (internal view). */
  | "internalPhoto"
  /** Whole unit and surroundings with DC/AC connected (GoodWe "picture A"). */
  | "wholeUnitPhoto"
  /** PV array details: panel make/model, panels, strings, panels per MPPT. */
  | "arrayDetails"
  /** Install location: indoor/outdoor, shaded/covered, clearance. */
  | "installLocation"
  /** Every string Voc + IR of every string. */
  | "stringTests"
  /** AC voltage at the inverter terminals with a photo. */
  | "acTerminalPhoto"
  /** N-E continuity at the AC terminals with a photo. */
  | "nePhoto"
  /** Inverter VDC with all strings disconnected. */
  | "vdcDisconnected"
  /** Signed commissioning report (photo/document). */
  | "commissioningReport";

export type WarrantyBrand = {
  key: string;
  name: string;
  /** Matches the make on the data plate / test sheet. */
  match: RegExp;
  /** Who lodges and where. */
  route: string;
  contact?: string;
  /** Extra evidence on top of the common fields. Enforced by the form (red, blocks the save). */
  evidence: EvidenceKey[];
  /** Asked for on request only (hint, not enforced). */
  onRequest?: EvidenceKey[];
  /** Days from the failure date to lodge. null = no published window. */
  claimWindowDays: number | null;
  claimWindowText: string;
  /** Standard product warranty in years. null = TBD. */
  termYears: number | null;
  termText: string;
  /** Needs prior written approval (RMA) before a swap or paid labour. */
  preApproval: boolean;
  /** Extended term depends on registration on the brand's platform. */
  registrationMatters?: boolean;
  /** Case / call reference is asked for on lodgement. */
  wantsCaseRef?: boolean;
  /** Return of the faulty unit after the replacement. */
  returnRule?: string;
  labour: string;
  sources: string[];
};

export const WARRANTY_BRANDS: WarrantyBrand[] = [
  {
    key: "goodwe",
    name: "GoodWe",
    match: /good\s*we/i,
    route: "Installer/distributor lodges; escalation by Zendesk ticket. An RMA report on GoodWe's template is required before any exchange.",
    evidence: ["wholeUnitPhoto", "arrayDetails", "installLocation"],
    claimWindowDays: 30,
    claimWindowText: "Claim within 1 month of failure; RMA report within 1 month of the solution being decided.",
    termYears: 5,
    termText: "5 years standard; 10 on GT / ES G2 / ET 15K+ / ESA, or 10 if registered and SEMS-connected.",
    preApproval: true,
    registrationMatters: true,
    labour: "On-site labour only if authorised beforehand, faulty unit returned and confirmed, claim within 2 months.",
    sources: [
      "https://www.goodwe.com.au/Public/Uploads/uploadfile/files/20261111/GOODWELimitedWarrantyforInverterSystemforAU&NZRev6.020261111EN.pdf",
      "https://vn.goodwe.com/Skippower/downloadFileF?id=12&mid=438",
    ],
  },
  {
    key: "sungrow",
    name: "Sungrow",
    match: /sun\s*grow/i,
    route: "Installer troubleshoots first (iSolarCloud), then lodges the online warranty claim. RMA number by email within 2 business days.",
    evidence: ["stringTests", "acTerminalPhoto", "nePhoto"],
    claimWindowDays: null,
    claimWindowText: "No lodgement window published. Return the faulty unit within 2-4 weeks of the replacement (billed if not back in 6 weeks).",
    termYears: null,
    termText: "TBD: add from Sungrow's AU warranty PDF.",
    preApproval: true,
    wantsCaseRef: true,
    returnRule: "Faulty unit back within 2-4 weeks of the replacement.",
    labour: "Service rebate via the online portal within 6 months of warranty approval.",
    sources: [
      "https://service.sungrowpower.com.au/Warranty/lodge-a-warranty",
      "https://service.sungrowpower.com.au/Warranty/warranty-claim",
      "https://service.sungrowpower.com.au/New%20knowledge%20base%20file/Testing%20Requirements%20for%20Warranty%20Claim%20Requests_V1.0_032025.pdf",
    ],
  },
  {
    key: "fronius",
    name: "Fronius",
    match: /fronius/i,
    route: "Installer raises a case with Fronius Technical Support (pv-support-australia@fronius.com).",
    evidence: [],
    onRequest: ["proofOfPurchase", "commissioningReport"],
    claimWindowDays: null,
    claimWindowText: "No window published.",
    termYears: 10,
    termText: "5+5 years (Warranty Plus): labour covered in years 1-5 only, parts + transport fee in years 6-10.",
    preApproval: false,
    labour: "Years 1-5: removal/replacement labour if done by Fronius or a specialist installer commissioned by Fronius.",
    sources: [
      "https://www.fronius.com/en/~/downloads/Solar%20Energy/Factsheets/SE_FS_5_Plus_5_Year_Fronius_Warranty_FAQ_EN_AU.pdf",
      "https://www.fronius.com/en/~/downloads/Solar%20Energy/Terms%20of%20Warranties/SE_ToW_EN.pdf",
    ],
  },
  {
    key: "solaredge",
    name: "SolarEdge",
    match: /solar\s*edge/i,
    route: "Installer portal case (or support@solaredge.net.au, 1800 465 567). SolarEdge diagnoses and issues the RMA.",
    evidence: ["proofOfPurchase", "firmware", "internalPhoto", "arrayDetails", "vdcDisconnected"],
    claimWindowDays: null,
    claimWindowText: "Promptly after discovery.",
    termYears: 12,
    termText: "12 years inverter, 25 years optimisers.",
    preApproval: true,
    wantsCaseRef: true,
    labour: "On-site labour/travel excluded unless agreed in writing. Ships the replacement free.",
    sources: [
      "https://knowledge-center.solaredge.com/sites/kc/files/se-limited-product-warranty-december-2025-aus.pdf",
      "https://knowledge-center.solaredge.com/sites/kc/files/se-inverter-installation-onsite-troubleshooting-checklist-application-note-nam.pdf",
    ],
  },
  {
    key: "solis",
    name: "Solis",
    match: /solis|ginlong/i,
    route: "Solis Australasia after-sales (service@solisinverters.com.au, 1800 928 995).",
    evidence: ["proofOfPurchase"],
    claimWindowDays: null,
    claimWindowText: "Online info within 3 days of notifying.",
    termYears: 5,
    termText: "5 years (+5 if registered on SolisCloud, bought on/after 1 Jan 2024, strings under 110 kW).",
    preApproval: false,
    registrationMatters: true,
    labour: "Parts only, no labour.",
    sources: ["https://www.solisinverters.au/aftersales", "https://www.solisinverters.au/uploads/files/202610/WARRANTY_TERMS_AND_CONDITIONS_FOR_AUS-NZ_ONLY.pdf"],
  },
  {
    key: "growatt",
    name: "Growatt",
    match: /growatt/i,
    route: "Installer lodges a Replacement Claim Form on the OSS portal (Service Hall > Replacement Claim Forms > Australia > serial).",
    evidence: [],
    claimWindowDays: null,
    claimWindowText: "Per portal.",
    termYears: null,
    termText: "TBD: add from Growatt's AU warranty PDF.",
    preApproval: false,
    labour: "Up to $150 inc GST per replacement, invoice Growatt.",
    sources: ["https://growatt9160.zendesk.com/hc/en-us/articles/35952039701785-Warranty-Claim-Instructions-for-Installer-and-Retailer", "https://au.growatt.com/upload/file/GRT_Warranty_Claim_Procedure.pdf"],
  },
  {
    key: "saj",
    name: "SAJ",
    match: /\bsaj\b/i,
    route: "Installer/distributor, then SAJ Australia (support@saj-electric.com.au).",
    evidence: ["proofOfPurchase"],
    claimWindowDays: null,
    claimWindowText: "Per policy.",
    termYears: null,
    termText: "TBD: add from SAJ's AU warranty PDF.",
    preApproval: false,
    labour: "Parts and transport, no labour.",
    sources: ["https://www.saj-electric.com/hubfs/SAJ%20%20Limited%20Warranty%20for%20Hybrid%20Inverter%20CH2%26CH3(Australian)%202607.pdf"],
  },
  {
    key: "alphaess",
    name: "AlphaESS",
    match: /alpha\s*-?\s*ess/i,
    route: "Installer first, or the complaint portal (cloud.alphaess.com/createComplaint), techsupport@alphaess.au.",
    evidence: [],
    onRequest: ["proofOfPurchase"],
    claimWindowDays: null,
    claimWindowText: "Per terms.",
    termYears: null,
    termText: "TBD: add from AlphaESS's AU warranty PDF.",
    preApproval: true,
    labour: "Labour only if pre-approved in writing.",
    sources: ["https://alphaess.au/cdn/shop/files/Warranty_Terms_Conditions-AU_A.pdf"],
  },
  {
    key: "redback",
    name: "Redback",
    match: /redback/i,
    route: "Installer investigates, then lodges with Redback Customer Support (portal.redbacktech.com/supportrequest). Redback issues W-number work orders for labour.",
    evidence: [],
    claimWindowDays: null,
    claimWindowText: "Labour invoices within 90 days. Confirm battery serials.",
    termYears: null,
    termText: "TBD: add from Redback's AU warranty PDF.",
    preApproval: false,
    labour: "Work orders ~$165 inc GST per attendance, invoice against the W-number within 90 days.",
    sources: ["https://digital.redbacktech.com/support-document/public/Redback%20Product%20Warranty%20Batteries%20vF112_20260703.pdf"],
  },
  {
    key: "kstar",
    name: "KSTAR",
    match: /kstar/i,
    route: "Email service_solarinverter@kstar.com.",
    evidence: ["proofOfPurchase", "commissioningReport"],
    claimWindowDays: 30,
    claimWindowText: "Within 1 month of discovering the fault.",
    termYears: 10,
    termText: "10 years (BlueSpark).",
    preApproval: false,
    labour: "Not published: ask the distributor.",
    sources: ["https://www.kstarnewenergy.com.au/support/service.html"],
  },
  {
    key: "huawei",
    name: "Huawei",
    match: /huawei/i,
    route: "Installer contacts Huawei support (1800 046 639), then the after-sales form. Huawei confirms and issues an RMA.",
    evidence: [],
    claimWindowDays: null,
    claimWindowText: "Faulty unit back within 15 business days.",
    termYears: null,
    termText: "TBD: add from Huawei's AU warranty PDF.",
    preApproval: false,
    returnRule: "Faulty unit back within 15 business days.",
    labour: "Replacement rebate $150 after invoice validation and the faulty unit returned.",
    sources: ["https://solar.huawei.com/-/media/SolarV4/solar-version2/asia-pacific/au/service-support/warranty/warranty3/item5/huawei-sun2000-inverter-warranty-and-service-condition-australia-20240527.pdf"],
  },
  {
    key: "enphase",
    name: "Enphase",
    match: /enphase/i,
    route: "Installer, via Enphase Service Manager. Enphase must remote-diagnose and issue the RMA before replacement.",
    evidence: [],
    claimWindowDays: 30,
    claimWindowText: "Defects within 30 days of discovery (secondary source).",
    termYears: 15,
    termText: "IQ8: 25 years if activated on/after 1 Oct 2024, else 15.",
    preApproval: true,
    labour: "$200 per truck roll + $25 per micro via Service Manager within 6 months; RMA before the swap.",
    sources: ["https://enphase.com/en-au/warranty/australia", "https://enphase.com/en-au/download/labor-reimbursement-anz"],
  },
  {
    key: "tesla",
    name: "Tesla",
    match: /tesla|powerwall/i,
    route: "Certified installer, or Tesla's Energy Installer Service Request. Don't return the unit before an RMA.",
    evidence: ["proofOfPurchase"],
    claimWindowDays: null,
    claimWindowText: "Per warranty.",
    termYears: null,
    termText: "TBD: add from the Powerwall AU warranty PDF.",
    preApproval: true,
    labour: "Not published: ask the distributor.",
    sources: ["https://energylibrary.tesla.com/docs/Public/EnergyStorage/Powerwall/General/Warranty/en-au/Powerwall-Warranty-AU-NZ-EN.pdf"],
  },
];

export const EVIDENCE_LABELS: Record<EvidenceKey, string> = {
  proofOfPurchase: "Proof of purchase / warranty certificate",
  firmware: "Firmware versions + photo of the about screen",
  internalPhoto: "Internal photo, covers off",
  wholeUnitPhoto: "Whole unit and surroundings photo",
  arrayDetails: "PV array details (panels, strings, per MPPT)",
  installLocation: "Install location (indoor/outdoor, cover, clearance)",
  stringTests: "Every string Voc + IR",
  acTerminalPhoto: "AC terminal voltage + photo",
  nePhoto: "N-E continuity + photo",
  vdcDisconnected: "VDC with all strings disconnected",
  commissioningReport: "Signed commissioning report",
};

/** Brand rows as JSON (match is a regex source string), for the server-side override upload. */
export type BrandJson = Omit<WarrantyBrand, "match"> & { match: string };

let overrides: WarrantyBrand[] | null = null;

/** Server-side brand table (uploaded by the office, stored in the Durable Object). Rows replace the built-in row with the same key; new keys are added. */
export function setBrandOverrides(rows: BrandJson[] | null): void {
  if (!rows?.length) {
    overrides = null;
    return;
  }
  overrides = rows.flatMap((r) => {
    try {
      // Fields left out keep the built-in value (e.g. a row without "evidence" keeps the built-in evidence list).
      return [{ ...r, match: new RegExp(r.match, "i") } as WarrantyBrand];
    } catch {
      return [];
    }
  });
}

export function activeBrands(): WarrantyBrand[] {
  if (!overrides) return WARRANTY_BRANDS;
  const byKey = new Map(WARRANTY_BRANDS.map((b) => [b.key, b]));
  for (const o of overrides) {
    const base = byKey.get(o.key);
    const defined = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    byKey.set(o.key, { evidence: [], claimWindowDays: null, claimWindowText: "", termYears: null, termText: "", preApproval: false, labour: "", route: "", sources: [], ...(base || {}), ...defined } as WarrantyBrand);
  }
  return [...byKey.values()];
}

export function brandFor(make: string | undefined): WarrantyBrand | undefined {
  const m = (make || "").trim();
  if (!m) return undefined;
  return activeBrands().find((b) => b.match.test(m));
}

/** Validates an uploaded brand table. Returns issues (empty = OK). */
export function brandJsonIssues(rows: unknown): Record<string, string> {
  const issues: Record<string, string> = {};
  if (!Array.isArray(rows)) return { brands: "Expected an array of brand rows." };
  const keys = new Set(Object.keys(EVIDENCE_LABELS));
  rows.forEach((r, i) => {
    const row = r as Partial<BrandJson>;
    const at = `brands[${i}]`;
    if (!row || typeof row.key !== "string" || !/^[a-z0-9-]+$/.test(row.key)) issues[at] = "key: a-z, 0-9, -";
    else if (typeof row.name !== "string" || typeof row.match !== "string") issues[at] = "name and match (regex string) are required";
    else {
      try {
        new RegExp(row.match, "i");
      } catch {
        issues[at] = "match is not a valid regex";
      }
      for (const e of [...(row.evidence || []), ...(row.onRequest || [])]) if (!keys.has(e)) issues[at] = `unknown evidence key ${e}`;
      if (row.claimWindowDays != null && !Number.isFinite(row.claimWindowDays)) issues[at] = "claimWindowDays must be a number or null";
      if (row.termYears != null && !Number.isFinite(row.termYears)) issues[at] = "termYears must be a number or null";
    }
  });
  return issues;
}

/** ServiceM8 ids (settings, not customer data). From notes/badge.json and notes/category.json, 5 Dec 2026. */
export const SM8_WARRANTY = {
  badgeUuid: "71846403-bc0e-41bf-91fd-1cff1efeba6b",
  categoryWarranty: "0ba71eda-d9a1-4bdb-b067-1cff17d4c98b",
  /** Jobs already in one of these categories keep it. */
  keepCategories: ["a183cbde-acd7-496c-badb-23e04af4064b" /* Inverter Swap */, "481c1d9c-3b85-45f8-bf39-23e04fe4a60b" /* Battery */],
} as const;

/** The active brand table as prompt text for the assistant (term, claim window, evidence, labour, pre-approval). */
export function brandTableText(): string {
  return activeBrands()
    .map((b) => {
      const ev = b.evidence.map((e) => EVIDENCE_LABELS[e] || e);
      const req = (b.onRequest || []).map((e) => `${EVIDENCE_LABELS[e] || e} (on request)`);
      return [
        `- ${b.name}: Route: ${b.route}`,
        `Term: ${b.termText}`,
        `Claim window: ${b.claimWindowText}`,
        `Brand evidence (on top of the form's common photos and tests): ${[...ev, ...req].join("; ") || "none extra"}`,
        `Labour: ${b.labour || "not stated"}`,
        b.preApproval ? "Needs RMA / written approval before any swap or paid labour." : "",
        b.registrationMatters ? "Registration on the brand platform changes the term: check it." : "",
        b.returnRule ? `Faulty unit return: ${b.returnRule}` : "",
        (b as { playbookGaps?: string }).playbookGaps ? `Unverified: ${(b as { playbookGaps?: string }).playbookGaps}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
    })
    .join("\n");
}
