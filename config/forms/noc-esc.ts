import { company } from "@/config/company";
import { fromTestValues, splitAddress } from "@/lib/forms/enotice-map";
import { parseSiteIds } from "@/lib/parse/site-ids";
import type { FieldDef, SectionDef, TemplateDef } from "@/lib/sheets/types";
import { YES_NO } from "./helpers";
import type { FormDefinition } from "./registry-types";
import { isoDay, safePart } from "./util";

/**
 * WA Notice of Completion (NOC) and Electrical Safety Certificate (ESC), prepared for lodgement in eNotice.
 * Sections follow the eNotice screens in order (eNotice Guide (Electrical), Building and Energy, Nov 2025),
 * with the generator / inverter / battery block copied from Infinity's lodged eNotice NOCs on ServiceM8.
 * The app never lodges: under r.52B(4D) of the Electricity (Licensing) Regulations 1991 the ESC must be
 * prepared in the eNotice portal, so the PDF is a draft for lodgement.
 */

export const PN_NEW = "Not lodged yet – lodge it now";
export const PN_LODGED = "Already lodged";
export const PN_NONE = "Not required";
/** "new" = lodge the Preliminary Notice first (normal for Infinity), "lodged" = it exists, "none" = not required. */
export function pnState(raw?: string): "new" | "lodged" | "none" {
  const v = (raw || "").trim();
  if (v === PN_LODGED || v === "Lodged") return "lodged";
  if (v === PN_NONE) return "none";
  return "new";
}

const NON_DOMESTIC = ["Commercial", "Industrial", "Mine Site", "Construction/Demolition Site", "Transportable/Mobile", "Other"];
const yn = (id: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ id, label, type: "choice", options: YES_NO, required: true, ...extra });
const ifYes = (field: string) => ({ field, in: ["Yes"] });
const ifNo = (field: string) => ({ field, in: ["No"] });
const qty = (id: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ id, label, type: "number", minOk: 0, ...extra });

export const nocSections: SectionDef[] = [
  {
    id: "noc-pn",
    title: "Preliminary Notice",
    summary:
      "Usually not lodged yet: the lodgement pack then starts with the Preliminary Notice screens (filled from this form). Lodge it, then write the E number here or on the job. The NOC and ESC are lodged under that same E number.",
    layout: "details",
    enotice: { notice: "NOC", screen: "Preliminary Notice Details", guidePage: 26 },
    fields: [
      { id: "pnStatus", label: "Preliminary Notice", type: "choice", options: [PN_NEW, PN_LODGED, PN_NONE], required: true, enotice: "Preliminary Notice Number, or tick 'Preliminary Notice not required'" },
      {
        id: "pnNumber",
        label: "Preliminary Notice number (E number)",
        type: "text",
        placeholder: "E1234567",
        hint: "Required if already lodged. If you lodge it now, leave blank and add the E number once eNotice gives it.",
        showIf: { field: "pnStatus", in: [PN_NEW, PN_LODGED, "Lodged"] },
        enotice: "Preliminary Notice Number",
      },
    ],
  },
  {
    id: "noc-contractor",
    title: "Electrical contractor",
    layout: "details",
    enotice: { notice: "PN", screen: "Electrical Contractor", guidePage: 11 },
    fields: [
      { id: "contractorName", label: "Electrical contractor", type: "text", required: true, enotice: "Please select Electrical Contractor" },
      { id: "contractorLicence", label: "EC licence number", type: "text", required: true, enotice: "EC/IH Licence No" },
      { id: "jobReference", label: "Your job reference", type: "text", enotice: "Your Job Reference (optional)" },
    ],
  },
  {
    id: "noc-type",
    title: "Type of work",
    summary: "Yes to the first question = existing supply (Alteration/Addition). No = new supply connection (New Installation, retailer details needed).",
    layout: "checks",
    enotice: { notice: "PN", screen: "Type of Work", guidePage: 12 },
    fields: [
      yn("energisedBefore", "Was the installation previously energised/connected to the electricity supply prior to this work?", { enotice: "Installation Energised/Connected to electricity supply?" }),
      yn("temporarySupply", "Was the electricity supply previously energised/connected as a temporary supply (e.g. builder's supply)?", { enotice: "Temporary Supply?" }),
    ],
  },
  {
    id: "noc-meter",
    title: "Meter and NMI",
    summary: "NMI and meter number are read from the ServiceM8 job description. eNotice validates the meter number and fills the address from it.",
    layout: "details",
    enotice: { notice: "PN", screen: "Meter Details", guidePage: 13 },
    fields: [
      { id: "meterNumber", label: "Meter number", type: "text", required: true, allowNa: true, enotice: "Meter Number (or: Reason for not providing meter number)" },
      { id: "meterType", label: "Type of meter installed / expected", type: "choice", options: ["CT Metering", "Direct"], required: true, enotice: "Type of Meter Installed/Expected" },
      { id: "nmi", label: "NMI", type: "text", allowNa: true, notEnotice: true, hint: "Not an eNotice field; kept for the record and checked (10 characters, 8001/8002, check digit)." },
    ],
  },
  {
    id: "noc-location",
    title: "Installation location",
    layout: "details",
    enotice: { notice: "PN", screen: "Installation Location", guidePage: 15, note: "Then Validate Address (Landgate / meter). Pick the suggested address if it matches." },
    fields: [
      { id: "lotNumber", label: "Lot number", type: "text", enotice: "Lot Number" },
      { id: "unitNumber", label: "Unit number", type: "text", enotice: "Unit Number" },
      { id: "streetNumber", label: "Street number", type: "text", enotice: "Street Number" },
      { id: "streetName", label: "Street", type: "text", required: true, enotice: "Street *" },
      { id: "suburb", label: "Locality / suburb", type: "text", required: true, enotice: "Locality *" },
      { id: "postcode", label: "Postcode", type: "text", required: true, enotice: "Postcode" },
      { id: "directions", label: "Directions", type: "textarea", enotice: "Directions - Please provide sufficient information (nearest corner, landmark etc.)" },
      { id: "gpsLocation", label: "GPS location", type: "text", placeholder: "-31.950527, 115.860457", enotice: "GPS Location (e.g. -31.950527, 115.860457)" },
    ],
  },
  {
    id: "noc-network",
    title: "Network operator and retailer",
    layout: "details",
    enotice: { notice: "PN", screen: "Network Operator", guidePage: 17, note: "Retailer is only shown for New Installations, and the NOC cannot be lodged for a new installation without it (NOC screen: Retailer Reference)." },
    fields: [
      { id: "networkOperator", label: "Network operator", type: "choice", options: ["Western Power", "Horizon Power", "Other"], required: true, enotice: "Network Operator *" },
      { id: "networkRef", label: "Network operator reference number", type: "text", enotice: "Reference Number (optional; project numbers, network upgrades)" },
      { id: "retailerName", label: "Electricity retailer", type: "text", required: true, showIf: ifNo("energisedBefore"), enotice: "Retailer Name (only for new installations)" },
      { id: "customerRef", label: "Customer reference number (account number)", type: "text", required: true, showIf: ifNo("energisedBefore"), enotice: "Customer Reference Number" },
    ],
  },
  {
    id: "noc-contacts",
    title: "Contact details",
    summary: "At least one name (owner/occupier or builder/client) and one phone or email. An email here makes eNotice send them a copy.",
    layout: "details",
    enotice: { notice: "PN", screen: "Contact Details", guidePage: 18 },
    fields: [
      { id: "ownerName", label: "Owner/occupier name", type: "text", enotice: "Owner/Occupier: Name" },
      { id: "ownerPhone", label: "Owner/occupier phone", type: "text", enotice: "Owner/Occupier: Phone Number" },
      { id: "ownerEmail", label: "Owner/occupier email", type: "text", enotice: "Owner/Occupier: Email Address" },
      { id: "builderName", label: "Builder/client name", type: "text", enotice: "Builder/Client: Name" },
      { id: "builderPhone", label: "Builder/client phone", type: "text", enotice: "Builder/Client: Phone Number" },
      { id: "builderEmail", label: "Builder/client email", type: "text", enotice: "Builder/Client: Email Address" },
    ],
  },
  {
    id: "noc-installation",
    title: "Installation type",
    layout: "details",
    enotice: { notice: "PN", screen: "Installation Type", guidePage: 19 },
    fields: [
      { id: "installationType", label: "Installation type", type: "choice", options: ["Domestic", ...NON_DOMESTIC], required: true, enotice: "Installation Type *" },
      { id: "installationOther", label: "Other: details", type: "text", required: true, showIf: { field: "installationType", in: ["Other"] }, enotice: "If other, please provide details." },
    ],
  },
  {
    id: "noc-details",
    title: "Details of work",
    layout: "details",
    enotice: { notice: "PN", screen: "Details of Work", guidePage: 20, note: "Points of supply and hazardous areas are hidden for Domestic." },
    fields: [
      qty("units", "Units / residences / tenancies linked with this notice", { enotice: "How many units / residences / tenancies are linked with this notice?" }),
      { id: "voltageLevel", label: "Voltage level", type: "choice", options: ["Single Phase 240V", "Three Phase 415V", "SWIS 480V Rural", "LV CT Metering", "High Voltage"], required: true, enotice: "Voltage Level *" },
      { id: "supplyArrangement", label: "Supply arrangement", type: "choice", options: ["Overhead Network Supply", "Underground Network Supply"], required: true, enotice: "Supply Arrangement *" },
      qty("pointsOfSupply", "No. of points of supply (WAER s3.5)", { showIf: { field: "installationType", in: NON_DOMESTIC }, enotice: "No. of Points of Supply (WAER s3.5)" }),
      yn("generators", "Are you installing a generator and/or an energy source? (e.g. generator, PV, inverter energy system, battery, hydrogen)", { enotice: "Generators and Energy Sources *" }),
      { id: "hazardousAreas", label: "Hazardous areas?", type: "choice", options: YES_NO, showIf: { field: "installationType", in: NON_DOMESTIC }, enotice: "Hazardous Areas?" },
      { id: "hazardousDetails", label: "Hazardous areas: details", type: "textarea", required: true, showIf: ifYes("hazardousAreas"), enotice: "If YES please provide details" },
    ],
  },
  {
    id: "noc-generators",
    title: "Generators and energy sources",
    summary: "Shown when you answer Yes above. Copied from Infinity's lodged eNotice NOCs (the public guide does not show this screen).",
    layout: "details",
    showIf: ifYes("generators"),
    enotice: { notice: "PN", screen: "Generators and Energy Sources (details)", note: "Field set from lodged NOC PDFs; exact screen layout not in the public guide." },
    fields: [
      qty("genCount", "No. of generators / energy sources", { required: true, enotice: "No." }),
      { id: "genTypes", label: "Type", type: "multi", options: ["PV", "Battery", "Generator", "Wind", "Hydrogen", "Other"], required: true, enotice: "Type" },
      qty("genPvKw", "PV rating (kW)", { unit: "kW", enotice: "Rating: PV" }),
      qty("genBatteryKwh", "Battery rating (kWh)", { unit: "kWh", enotice: "Rating: Battery" }),
      yn("altSupplyMode", "Alternative supply mode (backup / islanding)?", { enotice: "Alternative Supply Mode" }),
      { id: "inverters", label: "Inverters (make - model - serial), one per line", type: "textarea", required: true, showIf: { field: "genTypes", in: ["*"] }, enotice: "Inverters (make - model (AS4777 certificate) - serial)" },
      qty("inverterCapacity", "Total installed inverter capacity (kW)", { unit: "kW", required: true, enotice: "Total installed inverter capacity" }),
      { id: "batteries", label: "Batteries (make - model - serial), one per line", type: "textarea", enotice: "Batteries (make - model - serial)" },
      { id: "schemes", label: "Scheme participation", type: "multi", options: ["Small-scale Renewable Energy Scheme", "Western Australia Residential Battery Scheme"], enotice: "Scheme participation" },
      yn("shareConsent", "Customer consents to sharing generator and energy source details", { required: false, enotice: "Consent given for sharing of Generators and Energy Sources details" }),
    ],
  },
  {
    id: "noc-scope",
    title: "Work scope",
    summary: "Scope of work done under this notice (not including the existing installation). Number of altered/new items installed by you.",
    layout: "details",
    enotice: { notice: "PN", screen: "Details of Work Scope", guidePage: 21 },
    fields: [
      qty("mainSwitchboards", "Main switchboards", { enotice: "Main Switchboards" }),
      qty("distributionBoards", "Distribution boards", { enotice: "Distribution Boards" }),
      qty("subMains", "Sub-mains", { enotice: "Sub-mains" }),
      qty("finalSubcircuits", "Final sub-circuits", { enotice: "Final Sub-circuits" }),
      { id: "scopeOther", label: "Other (where above categories are not relevant)", type: "choice", options: YES_NO, enotice: "Other (where above categories are not relevant eg. replacement of mains connection box)" },
      yn("consumerMains", "Consumer mains?", { enotice: "Consumer Mains? *" }),
      qty("maxDemandAmps", "Calculated maximum demand for the additional load (A)", { unit: "A", required: true, showIf: ifYes("consumerMains"), enotice: "What is the calculated maximum demand (amps) for the additional load you have installed as per this notice? *" }),
      qty("consumerMainsSize", "Consumer mains size (mm²)", { unit: "mm²", required: true, showIf: ifYes("consumerMains"), enotice: "Consumer Mains Size (sq mm) *" }),
    ],
  },
  {
    id: "noc-items",
    title: "Installation items",
    summary: "Details of work done under this notice: number of altered/new items installed by you.",
    layout: "details",
    enotice: { notice: "PN", screen: "Installation Items", guidePage: 22, note: "With Consumer Mains = No, eNotice requires at least one installation item (unclear whether a generator counts; see report)." },
    fields: [
      qty("itemLights", "Lights", { enotice: "Lights" }),
      qty("itemSockets10", "Socket outlets 10A", { enotice: "Socket Outlets 10A" }),
      qty("itemSockets15", "Socket outlets ≥ 15A", { enotice: "Socket Outlets >= 15A" }),
      qty("itemCooking", "Cooking appliances", { enotice: "Cooking Appliances" }),
      qty("itemAircon", "Air conditioners / refrigerators", { enotice: "Air Conditioners / Refrigerators" }),
      qty("itemWaterHeaters", "Water heaters", { enotice: "Water Heaters" }),
      qty("itemMotors", "Motors", { enotice: "Motors" }),
      qty("itemMotorsKw", "Motors rating (kW)", { unit: "kW", enotice: "Rating (kW)" }),
      qty("itemRcds", "RCDs", { enotice: "RCDs" }),
      qty("itemSmokeAlarms", "Smoke alarms", { enotice: "Smoke Alarms" }),
      qty("itemPoolSpa", "Pool / spa equipment", { enotice: "Pool / Spa Equipment" }),
      qty("itemOtherFixed", "Other fixed equipment", { enotice: "Other Fixed Equipment" }),
    ],
  },
  {
    id: "noc-description",
    title: "Work description",
    layout: "details",
    enotice: { notice: "PN", screen: "Work Description", guidePage: 23 },
    fields: [
      { id: "workDescription", label: "Work description", type: "textarea", required: true, enotice: "Work Description *" },
      { id: "comments", label: "Comments", type: "textarea", enotice: "Comments" },
    ],
  },
  {
    id: "noc-general",
    title: "General information",
    layout: "checks",
    enotice: { notice: "PN", screen: "General Information", guidePage: 24 },
    fields: [
      yn("notResponsible", "Is there any electrical work for which you are not responsible?", { enotice: "Is there any electrical work for which you are not responsible? *" }),
      { id: "notResponsibleDetails", label: "Details of work you are not responsible for", type: "textarea", required: true, showIf: ifYes("notResponsible"), enotice: "If YES, please provide details" },
      yn("networkAttendance", "Is network operator attendance at site required?", { enotice: "Is network operator attendance at site required? *" }),
      { id: "networkAttendanceDetails", label: "Network operator attendance: details", type: "textarea", required: true, showIf: ifYes("networkAttendance"), enotice: "If YES, please provide details" },
    ],
  },
  {
    id: "noc-certify",
    title: "Certification of electrical installing work",
    layout: "checks",
    enotice: { notice: "NOC", screen: "Certification of Electrical Installing Work", guidePage: 28 },
    fields: [
      yn("nonCompliant", "Are you aware of any parts of the electrical installation that do not meet the requirements of the Electricity (Licensing) Regulations 1991 or are unsafe?", { badValues: ["Yes"], enotice: "(a) Are you aware of any parts ... unsafe?" }),
      { id: "nonCompliantDetails", label: "Non-compliance details (and Caller Receipt Number if you called the network operator)", type: "textarea", required: true, showIf: ifYes("nonCompliant"), enotice: "If YES, please provide details" },
      yn("part2", "Does the installation fully comply with Part 2 of the Wiring Rules (a Part 1 solution has not been used)?", { badValues: ["No"], enotice: "(b) Does the installation fully comply with Part 2 of the 'Wiring Rules'?" }),
      { id: "part2Details", label: "Part 1 solution details (engineer authorisation)", type: "textarea", required: true, showIf: ifNo("part2"), enotice: "If NO, please provide details" },
      yn("connected", "Has the electrical installing work subject of this notice been connected to the electricity supply?", { enotice: "(c) Has the electrical installing work ... been connected to the electricity supply?" }),
      { id: "energisedDate", label: "Date installation connected and energised", type: "text", required: true, placeholder: "dd/mm/yyyy", showIf: ifYes("connected"), enotice: "If YES, please provide date installation connected and energised" },
      yn("safeToConnect", "If not connected, is the work safe and ready to be connected?", { showIf: ifNo("connected"), badValues: ["No"], enotice: "(d) If not connected to electricity supply, is the work safe and ready to be connected?" }),
      { id: "notConnectedDetails", label: "Date work completed and why it cannot be connected", type: "textarea", required: true, showIf: ifNo("safeToConnect"), enotice: "If NO, please provide date work completed and why it cannot be connected" },
      yn("installedMeter", "Did you install this meter?", { required: false, enotice: "Meter number ... is installed at this location. Did you install this meter?" }),
      { id: "connectionType", label: "Type of connection", type: "choice", options: ["Permanent", "Temporary"], required: true, enotice: "Type of connection?" },
      { id: "testResultsFile", label: "Test results file to upload in eNotice (optional)", type: "text", enotice: "Test Results - Optional (Upload)" },
      { id: "ewName", label: "Electrician who checked and tested the work", type: "text", required: true, staff: { licence: "ewLicence", saa: "ewSaa", remember: true }, enotice: "Electrical Worker (select)" },
      { id: "ewLicence", label: "Electrical licence no.", type: "text", required: true, staffOf: "ewName", enotice: "Licence number (if not found in list)" },
      { id: "ewSaa", label: "SAA accreditation no.", type: "text", staffOf: "ewName", notEnotice: true },
      { id: "dateTested", label: "Date tested", type: "text", required: true, placeholder: "dd/mm/yyyy", enotice: "Date tested *" },
      { id: "completedDate", label: "Date of work completion", type: "text", required: true, placeholder: "dd/mm/yyyy", enotice: "Date of Work Completion (shown on the lodged NOC and ESC)" },
    ],
  },
  {
    id: "esc-details",
    title: "Electrical Safety Certificate",
    summary: "Lodged in eNotice after the NOC, with the same E number. eNotice emails the ESC to the customer if their email is in Contact details; otherwise give them a copy yourself within 28 days.",
    layout: "checks",
    enotice: { notice: "ESC", screen: "Notice of Completion Details / Details of RCD Protection / Defect Details", guidePage: 30 },
    fields: [
      { id: "nocNumber", label: "Notice of Completion number (same E number as the Preliminary Notice)", type: "text", placeholder: "E1234567", enotice: "Notice of Completion Number" },
      { id: "rcdTwo", label: "All the socket outlet and lighting final subcircuits of the installation are protected by at least two RCDs?", type: "choice", options: YES_NO, enotice: "All the socket outlet and lighting final subcircuits ... protected by at least two RCDs? (optional)" },
      { id: "rcdNotProtected", label: "Circuits not protected", type: "textarea", required: true, showIf: ifNo("rcdTwo"), enotice: "If NO, what circuits are not protected?" },
      { id: "defects", label: "Details of any defects observed (alterations and additions only)", type: "textarea", enotice: "Details of any defects observed" },
    ],
  },
  {
    id: "noc-signoff",
    title: "Sign off (draft)",
    summary:
      "I have prepared this NOC and ESC from the job and test records. They are NOT lodged. The electrical contractor's nominee or authorised electrician must review, certify and lodge them in eNotice.",
    layout: "declaration",
    fields: [
      { id: "signName", label: "Prepared by", type: "text", required: true, staff: { licence: "signLicence", saa: "signSaa" } },
      { id: "signLicence", label: "Electrical licence no.", type: "text", staffOf: "signName" },
      { id: "signSaa", label: "SAA accreditation no.", type: "text", staffOf: "signName" },
      { id: "signedAt", label: "Date", type: "date", required: true },
      { id: "signature", label: "Signature", type: "signature", required: true },
    ],
  },
];

export const nocTemplate: TemplateDef = {
  id: "noc-esc",
  name: "NOC & ESC",
  short: "WA Notice of Completion and Electrical Safety Certificate, prepared for eNotice",
  features: [],
  kind: "form",
  sectionIds: nocSections.map((s) => s.id),
  form: {
    title: "NOTICE OF COMPLETION & ESC",
    subtitle: "PREPARED FOR eNOTICE LODGEMENT",
    code: "IES-NOC-01 Rev 1",
    basis:
      "eNotice Guide (Electrical), Building and Energy WA (Nov 2025); Electricity (Licensing) Regulations 1991 r.52, 52A, 52B; Infinity's lodged eNotice NOC and ESC PDFs on ServiceM8.",
    headerFields: ["pnNumber", "meterNumber"],
  },
};

const E_NUMBER = /^E\d{6,8}$/i;
const n = (v?: string) => Number((v || "").trim()) || 0;

export const nocEsc: FormDefinition = {
  group: "noc-esc",
  groupName: "NOC & ESC",
  groupShort: "WA Notice of Completion and Safety Certificate, ready for eNotice. Not lodged by the app.",
  template: nocTemplate,
  sections: nocSections,
  pdf: "noc",
  filename: (ctx) => `eNotice-lodgement-pack-${safePart(ctx.jobNumber, "job")}-${isoDay(ctx.when)}.pdf`,
  matches: /^eNotice-lodgement-pack-/i,
  prefill: (job) => {
    const ids = parseSiteIds(job.description);
    const addr = splitAddress(job.address);
    const out: Record<string, string> = {
      jobReference: job.jobNumber,
      lotNumber: addr.lot || "",
      unitNumber: addr.unit || "",
      streetNumber: addr.streetNumber || "",
      streetName: addr.street || "",
      suburb: addr.suburb || "",
      postcode: addr.postcode || "",
      ownerName: job.contact?.name || job.companyName.replace(/^Sample:\s*/i, ""),
      ownerPhone: job.contact?.phone || "",
      ownerEmail: job.contact?.email || "",
      testResultsFile: `Infinity-Solar-Test-Report-${job.jobNumber}.pdf (on the ServiceM8 job)`,
    };
    if (ids.nmi) out.nmi = ids.nmi.value;
    if (ids.meterNumber) out.meterNumber = ids.meterNumber.value;
    if (/^800[12]/.test(ids.nmi?.value || "")) out.networkOperator = "Western Power";
    if (/synergy/i.test(job.description)) out.retailerName = "Synergy";
    return out;
  },
  companyValues: () => ({ contractorName: "Infinity Electrical & Solar Pty Ltd", contractorLicence: company.contractorLicence }),
  defaults: () => ({
    pnStatus: PN_NEW,
    installationType: "Domestic",
    units: "1",
    generators: "Yes",
    meterType: "Direct",
    connectionType: "Permanent",
    notResponsible: "No",
    networkAttendance: "No",
    nonCompliant: "No",
    part2: "Yes",
  }),
  fromTest: (values) => {
    const t = fromTestValues(values);
    const out: Record<string, string> = { ...t };
    if (t.installerName) {
      out.ewName = t.installerName;
      if (t.installerLicence) out.ewLicence = t.installerLicence;
      if (t.cecNumber) out.ewSaa = t.cecNumber;
    }
    delete out.installerName;
    delete out.installerLicence;
    delete out.cecNumber;
    delete out.testOverall;
    return out;
  },
  check: (values) => {
    const v = (id: string) => (values[id]?.value || "").trim();
    const out: { id: string; message: string }[] = [];
    const pn = pnState(v("pnStatus"));
    if (pn === "lodged" && !v("pnNumber")) out.push({ id: "pnNumber", message: "Required: the E number of the lodged Preliminary Notice." });
    if (pn !== "none" && v("pnNumber") && !E_NUMBER.test(v("pnNumber"))) out.push({ id: "pnNumber", message: "eNotice numbers look like E1234567." });
    if (v("nocNumber") && !E_NUMBER.test(v("nocNumber"))) out.push({ id: "nocNumber", message: "eNotice numbers look like E1234567." });
    if (v("postcode") && !/^6\d{3}$/.test(v("postcode"))) out.push({ id: "postcode", message: "WA postcodes are 4 digits starting with 6." });
    if (!v("ownerName") && !v("builderName")) out.push({ id: "ownerName", message: "eNotice needs at least one name: owner/occupier or builder/client." });
    if (![v("ownerPhone"), v("ownerEmail"), v("builderPhone"), v("builderEmail")].some(Boolean)) out.push({ id: "ownerPhone", message: "eNotice needs one contact method: a phone number or an email." });
    for (const id of ["ownerEmail", "builderEmail"]) if (v(id) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v(id))) out.push({ id, message: "Check the email address." });
    const items = ["itemLights", "itemSockets10", "itemSockets15", "itemCooking", "itemAircon", "itemWaterHeaters", "itemMotors", "itemRcds", "itemSmokeAlarms", "itemPoolSpa", "itemOtherFixed"];
    if (v("consumerMains") === "No" && v("generators") !== "Yes" && !items.some((id) => n(v(id)) > 0)) {
      out.push({ id: "itemLights", message: "With no consumer mains, eNotice needs at least one installation item." });
    }
    if (pn !== "none" && v("nocNumber") && v("pnNumber") && v("nocNumber").toUpperCase() !== v("pnNumber").toUpperCase()) {
      out.push({ id: "nocNumber", message: "The NOC normally has the same E number as the Preliminary Notice. Check it." });
    }
    return out;
  },
  assistantContext:
    "WA Notice of Completion (NOC) and Electrical Safety Certificate (ESC) prepared for eNotice. NOC to the network operator within 3 days of completing notifiable work (r.52); ESC to the person the work was done for within 28 days (r.52B), prepared in the eNotice portal (r.52B(4D)). The app prepares a lodgement pack and a draft ESC only; nothing is lodged.",
  noteTitle: "NOC/ESC prepared, NOT yet lodged",
};
