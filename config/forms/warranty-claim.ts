import { brandFor, SM8_WARRANTY, activeBrands } from "@/config/warranty/brands";
import { claimedItem, eligibilityFor, isoFromAu, requiredEvidence, v as val } from "@/lib/warranty/eligibility";
import type { FieldDef, FieldValue, SectionDef, TemplateDef } from "@/lib/sheets/types";
import { YES_NO } from "./helpers";
import type { FormDefinition, FormJob } from "./registry-types";
import { isoDay, oneLine, safePart } from "./util";

/**
 * Warranty Claim (spec /infinity-warranty-spec section 1). Six steps after the data plate photos:
 * job + customer, equipment, fault, test readings, photos, outcome + sign-off.
 * Brand evidence, claim windows and terms come from config/warranty/brands.ts.
 * On save the app writes the claim PDF + JSON, a diary note, the Warranty badge and category, and a claim record
 * the Warranty bot reads through /api/warranty/claims.
 */

export const FAULTY_ITEMS = ["Inverter", "Battery", "Microinverter(s)", "Meter or CT", "Optimiser", "Gateway or comms", "Other"];
export const MONITORING = [
  "SEMS", "SolisCloud", "iSolarCloud", "Solar.web", "SolarEdge Monitoring", "ShinePhone/OSS", "eSAJ", "AlphaCloud", "Redback portal", "FusionSolar", "Enlighten", "Tesla app", "None",
];
export const MAX_STRINGS = 6;
const DATE = { type: "text" as const, placeholder: "dd/mm/yyyy" };
const photo = (id: string, label: string, hint: string, extra: Partial<FieldDef> = {}): FieldDef => ({
  id,
  label,
  type: "text",
  placeholder: "Caption",
  hint,
  photoEvidence: true,
  photoPrompt: true,
  ...extra,
});
const OTHER_ITEMS = ["Meter or CT", "Optimiser", "Gateway or comms", "Other"];
const ifItem = (...items: string[]) => ({ field: "faultyItem", in: items });
const fromString = (n: number) => ({ field: "stringCount", in: Array.from({ length: 12 - n + 1 }, (_, i) => String(n + i)) });

function stringFields(n: number): FieldDef[] {
  const showIf = n === 1 ? undefined : fromString(n);
  const p = `s${n}.`;
  return [
    { id: `${p}vocMeasured`, label: `String ${n}: Voc measured`, type: "number", unit: "V", ...(showIf ? { showIf } : {}) },
    { id: `${p}iscMeasured`, label: `String ${n}: Isc (or operating current)`, type: "number", unit: "A", ...(showIf ? { showIf } : {}) },
    { id: `${p}polarity`, label: `String ${n}: polarity`, type: "passfail", allowNa: true, ...(showIf ? { showIf } : {}) },
    { id: `${p}irPos`, label: `String ${n}: IR + to earth`, type: "number", unit: "MΩ", ...(showIf ? { showIf } : {}) },
    { id: `${p}irNeg`, label: `String ${n}: IR − to earth`, type: "number", unit: "MΩ", ...(showIf ? { showIf } : {}) },
  ];
}

export const warrantySections: SectionDef[] = [
  {
    id: "wc-job",
    title: "Job and customer",
    summary: "From the ServiceM8 job. Check the customer details: the Warranty bot uses them for updates.",
    layout: "details",
    fields: [
      { id: "jobNumber", label: "Job no.", type: "text", required: true },
      { id: "clientName", label: "Customer", type: "text", required: true },
      { id: "siteAddress", label: "Site address", type: "text", required: true },
      { id: "ownerName", label: "Customer contact name", type: "text" },
      { id: "ownerPhone", label: "Customer phone", type: "text" },
      { id: "ownerEmail", label: "Customer email", type: "text" },
      { id: "installer", label: "Who installed the system?", type: "choice", options: ["Infinity", "Another installer", "Unknown"], required: true },
      { id: "installJob", label: "Original Infinity install job no.", type: "text", showIf: { field: "installer", in: ["Infinity"] }, hint: "From the customer's job history (earliest install job at this address)." },
      { id: "installDate", label: "Install / commissioning date", ...DATE, required: true, hint: "Original install job, commissioning report, or the customer's paperwork." },
      photo("photo.proof", "Proof of purchase / install", "Invoice, COES/ESC or warranty certificate. Required when it isn't our install, and for SolarEdge, Solis, KSTAR, Tesla and SAJ.", { photoPrompt: false }),
      { id: "techName", label: "Attending electrician", type: "text", required: true, staff: { licence: "techLicence", saa: "techSaa", remember: true } },
      { id: "techLicence", label: "EW licence no.", type: "text", staffOf: "techName" },
      { id: "techSaa", label: "SAA accreditation no.", type: "text", staffOf: "techName" },
      { id: "attendanceDate", label: "Date of attendance", ...DATE, required: true },
      { id: "failureDate", label: "Date the fault started", ...DATE, required: true, hint: "Drives the GoodWe / KSTAR 1-month and Enphase 30-day claim windows." },
    ],
  },
  {
    id: "wc-equipment",
    title: "Equipment",
    summary: "Filled from the data plate photos and the latest test report. Serial and plate photo are required.",
    layout: "details",
    fields: [
      { id: "faultyItem", label: "Faulty item", type: "choice", options: FAULTY_ITEMS, required: true },
      { id: "inverterMake", label: "Inverter make", type: "text" },
      { id: "inverterModel", label: "Inverter model", type: "text" },
      { id: "inverterSerial", label: "Inverter serial", type: "text" },
      { id: "inverterKw", label: "Inverter rated power", type: "number", unit: "kW" },
      { id: "inverterPhases", label: "Phases", type: "select", options: ["1", "3"] },
      { id: "batteryMake", label: "Battery make", type: "text", hint: "Hybrid / ESS: GoodWe asks for the battery too." },
      { id: "batteryModel", label: "Battery model", type: "text" },
      { id: "batterySerial", label: "Battery serial(s)", type: "text", hint: "Several modules: separate with commas." },
      { id: "batteryKwh", label: "Battery capacity", type: "number", unit: "kWh" },
      { id: "itemMake", label: "Faulty item make", type: "text", showIf: ifItem(...OTHER_ITEMS) },
      { id: "itemModel", label: "Faulty item model", type: "text", showIf: ifItem(...OTHER_ITEMS) },
      { id: "itemSerial", label: "Faulty item serial", type: "text", showIf: ifItem(...OTHER_ITEMS) },
      { id: "firmware", label: "Firmware version(s)", type: "text", hint: "SolarEdge: CPU, DSP1, DSP2 and country code." },
      photo("photo.firmware", "Firmware / about screen", "Photo of the about or status screen.", { photoPrompt: false }),
      { id: "monitoring", label: "Monitoring platform", type: "select", options: MONITORING },
      { id: "plantName", label: "Plant / site name or ID", type: "text" },
      { id: "monitoringAccess", label: "Monitoring access", type: "choice", options: ["Installer access", "Customer to share", "No access", "Unknown"], hint: "Can we (and the manufacturer) see the plant remotely?" },
      { id: "registered", label: "Registered with the manufacturer?", type: "choice", options: ["Yes", "No", "Unknown"], required: true },
      { id: "panelMake", label: "Panel make", type: "text" },
      { id: "panelModel", label: "Panel model", type: "text" },
      { id: "panelQty", label: "Number of panels", type: "number" },
      { id: "stringCount", label: "Number of strings", type: "number", minOk: 0, maxOk: 12 },
      { id: "stringLayout", label: "Panels per MPPT / string", type: "text", placeholder: "10+9" },
      { id: "location", label: "Installed", type: "choice", options: ["Indoor", "Outdoor"] },
      { id: "covered", label: "Shaded or covered?", type: "choice", options: ["Shaded / covered", "Exposed"] },
      { id: "clearance", label: "Clearance around the unit", type: "choice", options: ["≤0.6 m", ">0.6 m"] },
      { id: "accessories", label: "Other installed accessories", type: "multi", options: ["Battery", "Backup interface", "EV charger", "Meter", "Generator"], allowOther: true },
    ],
  },
  {
    id: "wc-fault",
    title: "Fault",
    summary: "Manufacturers reject claims without the error and the troubleshooting done.",
    layout: "details",
    fields: [
      { id: "faultDescription", label: "Fault description", type: "textarea", required: true, hint: "Symptom, how often, effect: no generation / partial / comms only / alarm only." },
      { id: "errorCodes", label: "Error code(s)", type: "text", placeholder: "F23, Isolation fault" },
      photo("photo.error", "Error screen / event log", "Required: photo of the error screen or event log."),
      photo("photo.monitoring", "Monitoring screenshot", "Fault history or generation graph.", { photoPrompt: false }),
      { id: "leadUp", label: "What led up to it", type: "textarea", hint: "Storm, grid outage, recent works, earlier claims and their numbers." },
      { id: "caseRef", label: "Manufacturer case / call reference", type: "text", hint: "If you rang tech support on site (Sungrow and SolarEdge ask for it)." },
      { id: "troubleshooting", label: "Troubleshooting done and the result", type: "textarea", required: true, hint: "Reset, firmware update, isolator cycle, remote session." },
      { id: "externalCause", label: "Is the fault external to the unit? (grid overvoltage, wiring, water, pests, isolator)", type: "choice", options: ["Yes", "No", "Unsure"], required: true, badValues: ["Yes"] },
    ],
  },
  {
    id: "wc-tests",
    title: "Test readings",
    summary: "Copied from the test sheet where there is one. Sungrow's testing requirements set the minimum.",
    layout: "readings",
    fields: [
      ...Array.from({ length: MAX_STRINGS }, (_, i) => stringFields(i + 1)).flat(),
      { id: "irVoltage", label: "IR test voltage", type: "select", options: ["250 V", "500 V", "1000 V"] },
      { id: "acVoltage", label: "AC voltage at the inverter AC terminals", type: "number", unit: "V" },
      photo("photo.acTerminal", "AC terminal voltage photo", "Probes visible. Sungrow: required.", { photoPrompt: false }),
      { id: "neContinuity", label: "N–E continuity at the AC terminals", type: "number", unit: "Ω" },
      photo("photo.ne", "N–E continuity photo", "Show the meter setting. Sungrow: required.", { photoPrompt: false }),
      { id: "acIrMohm", label: "AC insulation resistance", type: "number", unit: "MΩ" },
      { id: "batteryDcVoltageMeasured", label: "Battery DC voltage at the terminals", type: "number", unit: "V", showIf: ifItem("Battery") },
      photo("photo.batteryDc", "Battery DC voltage photo", "Probes visible.", { photoPrompt: false, showIf: ifItem("Battery") }),
      { id: "meterTests", label: "Meter tests (RS485 disconnected / connected, A/B voltage)", type: "textarea", showIf: ifItem("Meter or CT") },
      { id: "vdcDisconnected", label: "Inverter VDC with all strings disconnected (LCD / SetApp)", type: "number", unit: "V", hint: "SolarEdge: required." },
    ],
  },
  {
    id: "wc-photos",
    title: "Photos",
    summary: "The data plate goes first in the claim PDF. Prompts don't block, except where the brand needs the photo.",
    layout: "details",
    fields: [
      photo("photo.plate", "Data plate", "Required. Serial must be legible. Plate photos from the first step count."),
      photo("photo.wholeUnit", "Whole unit and surroundings", "DC and AC connected (GoodWe 'picture A'). GoodWe: required."),
      photo("photo.isolators", "DC and AC isolators", ""),
      photo("photo.internal", "Wiring / terminals, covers off", "SolarEdge: required (internal view)."),
      photo("photo.switchboard", "Switchboard", ""),
      photo("photo.battery", "Battery wiring / backup interface", "If fitted.", { photoPrompt: false }),
      photo("photo.damage", "Visible damage (burn, water, pests)", "", { photoPrompt: false }),
      photo("photo.meter1", "Test meter photo", "", { photoPrompt: false }),
      photo("photo.meter2", "Test meter photo 2", "", { photoPrompt: false }),
      photo("photo.extra1", "Extra photo", "", { photoPrompt: false }),
      photo("photo.commissioning", "Signed commissioning report", "KSTAR: required.", { photoPrompt: false }),
      { id: "videoNote", label: "Video (optional)", type: "text", placeholder: "e.g. noise video saved to the ServiceM8 job" },
    ],
  },
  {
    id: "wc-outcome",
    title: "Outcome and sign-off",
    summary: "What you left on site. The office and the Warranty bot take it from here.",
    layout: "declaration",
    fields: [
      { id: "techAction", label: "What did you do?", type: "choice", options: ["Left running", "Left isolated (safe)", "Temporary fix", "Removed unit"], required: true },
      { id: "safeToLeave", label: "Is the system safe to leave?", type: "choice", options: YES_NO, required: true, badValues: ["No"] },
      { id: "customerTold", label: "Customer told: warranty claim will be lodged, we'll keep them updated", type: "choice", options: ["Yes", "No"], required: true, badValues: ["No"] },
      { id: "preferredChannel", label: "Customer's preferred update channel", type: "choice", options: ["SMS", "Email", "Both"], required: true },
      { id: "accessNotes", label: "Access notes for the return visit", type: "textarea", placeholder: "Dogs, gate code, best days" },
      { id: "signedAt", label: "Date", type: "date", required: true },
      { id: "signature", label: "Electrician's signature", type: "signature", required: true },
    ],
  },
];

export const warrantyTemplate: TemplateDef = {
  id: "warranty-claim",
  name: "Warranty Claim",
  short: "Inverter, battery or component fault: claim pack for the manufacturer",
  features: ["pv", "battery"],
  kind: "form",
  sectionIds: warrantySections.map((s) => s.id),
  form: {
    title: "WARRANTY CLAIM",
    subtitle: "MANUFACTURER WARRANTY CLAIM - TECHNICAL REPORT",
    code: "IES-WC-01 Rev 1",
    basis: "Infinity warranty spec (5 Dec 2026): manufacturers' AU warranty terms and claim checklists (GoodWe, Sungrow, Fronius, SolarEdge, Solis, Growatt, SAJ, AlphaESS, Redback, KSTAR, Huawei, Enphase, Tesla).",
    headerFields: ["jobNumber"],
  },
};

const today = () => isoDay(new Date());
const hasPhoto = (values: Record<string, FieldValue | undefined>, id: string) => !!values[id]?.photoDataUrl;
/** Plate photos taken in the plates step fill make/model/serial with a photo source. */
const plateScanned = (values: Record<string, FieldValue | undefined>) =>
  ["inverterSerial", "batterySerial", "inverterModel", "batteryModel"].some((id) => values[id]?.source?.kind === "photo");

export function warrantyCheck(values: Record<string, FieldValue | undefined>, now = today()): { id: string; message: string }[] {
  const out: { id: string; message: string }[] = [];
  const v = (id: string) => val(values, id);
  const item = claimedItem(values);
  const brand = brandFor(item.make);
  const need = requiredEvidence(values);
  const makeId = item.type === "Battery" ? "batteryMake" : OTHER_ITEMS.includes(item.type) ? "itemMake" : "inverterMake";
  const modelId = makeId.replace("Make", "Model");
  const serialId = makeId.replace("Make", "Serial");
  if (!item.make) out.push({ id: makeId, message: "Required: the make of the faulty item." });
  if (!item.model) out.push({ id: modelId, message: "Required: the model of the faulty item." });
  if (!item.serial) out.push({ id: serialId, message: "Required: the serial of the faulty item (from the data plate)." });
  for (const id of ["installDate", "attendanceDate", "failureDate"]) {
    if (v(id) && !isoFromAu(v(id))) out.push({ id, message: "Use dd/mm/yyyy." });
  }
  const install = isoFromAu(v("installDate"));
  const failure = isoFromAu(v("failureDate"));
  const attended = isoFromAu(v("attendanceDate"));
  if (install && install > now) out.push({ id: "installDate", message: "The install date is in the future." });
  if (failure && failure > now) out.push({ id: "failureDate", message: "The fault start date is in the future." });
  if (failure && install && failure < install) out.push({ id: "failureDate", message: "The fault can't start before the install date." });
  if (attended && failure && attended < failure) out.push({ id: "attendanceDate", message: "Attendance is before the fault started. Check the dates." });
  for (const id of ["ownerEmail"]) if (v(id) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v(id))) out.push({ id, message: "Check the email address." });
  if (["SMS", "Both"].includes(v("preferredChannel")) && !v("ownerPhone")) out.push({ id: "ownerPhone", message: "Updates by SMS: add the customer's mobile." });
  if (["Email", "Both"].includes(v("preferredChannel")) && !v("ownerEmail")) out.push({ id: "ownerEmail", message: "Updates by email: add the customer's email." });
  if (!hasPhoto(values, "photo.plate") && !plateScanned(values)) out.push({ id: "photo.plate", message: "Required: a data plate photo (here or in the plate step)." });
  if (!hasPhoto(values, "photo.error")) out.push({ id: "photo.error", message: "Required: photo of the error screen or event log." });
  const who = brand ? brand.name : "This brand";
  if (need.has("proofOfPurchase") && !hasPhoto(values, "photo.proof")) {
    out.push({ id: "photo.proof", message: v("installer") !== "Infinity" ? "Required: proof of purchase (not our install)." : `Required by ${who}: proof of purchase / warranty certificate.` });
  }
  if (need.has("firmware")) {
    if (!v("firmware")) out.push({ id: "firmware", message: `Required by ${who}: firmware versions (CPU, DSP1, DSP2, country).` });
    if (!hasPhoto(values, "photo.firmware")) out.push({ id: "photo.firmware", message: `Required by ${who}: photo of the firmware / about screen.` });
  }
  if (need.has("internalPhoto") && !hasPhoto(values, "photo.internal")) out.push({ id: "photo.internal", message: `Required by ${who}: internal photo with the covers off.` });
  if (need.has("wholeUnitPhoto") && !hasPhoto(values, "photo.wholeUnit")) out.push({ id: "photo.wholeUnit", message: `Required by ${who}: whole unit with surroundings.` });
  if (need.has("arrayDetails")) {
    if (!v("panelMake")) out.push({ id: "panelMake", message: `Required by ${who}: panel make.` });
    if (!v("panelQty")) out.push({ id: "panelQty", message: `Required by ${who}: number of panels.` });
    if (!v("stringLayout")) out.push({ id: "stringLayout", message: `Required by ${who}: panels per MPPT / string.` });
  }
  if (need.has("installLocation")) {
    for (const id of ["location", "covered", "clearance"]) if (!v(id)) out.push({ id, message: `Required by ${who}.` });
  }
  if (need.has("stringTests") && item.type !== "Battery" && !OTHER_ITEMS.includes(item.type)) {
    const strings = Math.min(MAX_STRINGS, Math.max(1, Number(v("stringCount")) || 1));
    for (let i = 1; i <= strings; i++) {
      for (const f of ["vocMeasured", "irPos", "irNeg"]) if (!v(`s${i}.${f}`)) out.push({ id: `s${i}.${f}`, message: `Required by ${who}: every string's Voc and IR.` });
    }
    if (!v("irVoltage")) out.push({ id: "irVoltage", message: `Required by ${who}: the IR test voltage.` });
  }
  if (need.has("acTerminalPhoto")) {
    if (!v("acVoltage")) out.push({ id: "acVoltage", message: `Required by ${who}: AC voltage at the terminals.` });
    if (!hasPhoto(values, "photo.acTerminal")) out.push({ id: "photo.acTerminal", message: `Required by ${who}: AC terminal voltage photo.` });
  }
  if (need.has("nePhoto")) {
    if (!v("neContinuity")) out.push({ id: "neContinuity", message: `Required by ${who}: N–E continuity.` });
    if (!hasPhoto(values, "photo.ne")) out.push({ id: "photo.ne", message: `Required by ${who}: N–E continuity photo.` });
  }
  if (need.has("vdcDisconnected") && item.type === "Inverter" && !v("vdcDisconnected")) out.push({ id: "vdcDisconnected", message: `Required by ${who}: VDC with all strings disconnected.` });
  if (need.has("commissioningReport") && !hasPhoto(values, "photo.commissioning")) out.push({ id: "photo.commissioning", message: `Required by ${who}: signed commissioning report.` });
  if (item.type === "Battery" && !v("batteryDcVoltageMeasured")) out.push({ id: "batteryDcVoltageMeasured", message: "Battery claims: measure the DC voltage at the terminals." });
  return out;
}

/** Banners for the sheet: eligibility, pre-approval, not our install, external cause. */
export function warrantyBanners(values: Record<string, FieldValue | undefined>, now = today()) {
  const e = eligibilityFor(values, now);
  const out: { tone: "ok" | "warn" | "danger"; title: string; text: string }[] = [];
  const brandLine = e.brand ? `${e.brand.name}: ${e.brand.route}` : "Brand not in the table: check who to lodge with.";
  const tone = e.eligibility === "in_warranty" ? "ok" : e.eligibility === "unknown" ? "warn" : "danger";
  const deadline = e.claimDeadline ? ` Claim deadline ${e.claimDeadline.split("-").reverse().join("/")}.` : "";
  out.push({ tone, title: `Warranty check: ${e.summary}`, text: `${e.termNote}.${deadline} ${brandLine}` });
  for (const w of e.warnings) out.push({ tone: /not a warranty|Not our install|passed/.test(w) ? "danger" : "warn", title: w.split(":")[0], text: w });
  for (const h of e.hints) out.push({ tone: "warn", title: "Hint", text: h });
  return out;
}

export function warrantySuggest(job: FormJob): boolean {
  return /\bwarrant(y|ies)\b/i.test(job.description || "") || !!job.badges?.includes(SM8_WARRANTY.badgeUuid) || job.categoryUuid === SM8_WARRANTY.categoryWarranty;
}

export const warrantyClaim: FormDefinition = {
  group: "warranty-claim",
  groupName: "Warranty Claim",
  groupShort: "Faulty inverter, battery or part: evidence for the manufacturer, eligibility check, claim to the Warranty bot.",
  template: warrantyTemplate,
  sections: warrantySections,
  pdf: "warranty",
  usesPlates: true,
  filename: (ctx) => {
    const item = claimedItem(ctx.values as Record<string, FieldValue>);
    const brand = brandFor(item.make)?.name || item.make;
    return `Warranty-Claim-${safePart(ctx.jobNumber, "JOB")}-${safePart(brand, "Brand")}-${safePart(item.serial, "SN")}-${isoDay(ctx.when).replace(/-/g, "")}.pdf`;
  },
  matches: /^Warranty-Claim-.*\.pdf$/i,
  prefill: (job) => ({ siteAddress: oneLine(job.address) }),
  fromTest: (values) => {
    const out: Record<string, string> = {};
    const keys = [
      "inverterMake", "inverterModel", "inverterSerial", "inverterKw", "inverterPhases", "batteryMake", "batteryModel", "batterySerial", "batteryKwh",
      "panelMake", "panelModel", "panelQty", "firmware", "stringCount", "stringLayout", "acIrMohm", "batteryDcVoltageMeasured",
    ];
    for (const id of keys) if (val(values, id)) out[id] = val(values, id);
    for (let i = 1; i <= MAX_STRINGS; i++) {
      for (const f of ["vocMeasured", "iscMeasured", "polarity", "irPos", "irNeg"]) if (val(values, `s${i}.${f}`)) out[`s${i}.${f}`] = val(values, `s${i}.${f}`);
    }
    if (val(values, "s1.irVoltage")) out.irVoltage = val(values, "s1.irVoltage");
    return out;
  },
  check: (values) => warrantyCheck(values),
  banners: (values, sectionId) => (["wc-equipment", "wc-fault", "wc-outcome"].includes(sectionId) ? warrantyBanners(values) : []),
  suggest: warrantySuggest,
  assistantContext: `Manufacturer warranty claim for a faulty inverter, battery or component. Collect the evidence each brand asks for, check the warranty term and claim window, and record what was left on site. Brand table: ${activeBrands().map(
    (b) => `${b.name}: ${b.route} Evidence: ${[...b.evidence, ...(b.onRequest || []).map((e) => `${e} (on request)`)].join(", ") || "common fields"}. Window: ${b.claimWindowText} Term: ${b.termText}${b.preApproval ? " RMA before any swap." : ""}`,
  ).join(" | ")}`,
  noteTitle: "WARRANTY CLAIM submitted",
};
