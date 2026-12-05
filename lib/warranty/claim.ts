import { brandFor, EVIDENCE_LABELS } from "@/config/warranty/brands";
import { MAX_STRINGS } from "@/config/forms/warranty-claim";
import { company } from "@/config/company";
import type { FieldValue } from "@/lib/sheets/types";
import { auFromIso, claimedItem, eligibilityFor, isoFromAu, requiredEvidence, v, type Eligibility } from "./eligibility";
import { warrantyCheck } from "@/config/forms/warranty-claim";

type Values = Record<string, FieldValue | undefined>;

/** Lifecycle states (spec section 4), in order. */
export const CLAIM_STATES = [
  "submitted",
  "received_by_bot",
  "lodged",
  "info_requested",
  "rma_issued",
  "replacement_approved",
  "rejected",
  "shipped",
  "delivered",
  "return_install_booked",
  "installed",
  "old_unit_returned",
  "labour_claimed",
  "client_invoiced",
  "closed",
] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

export const STATE_LABELS: Record<ClaimState, string> = {
  submitted: "Submitted by tech",
  received_by_bot: "Received by Warranty bot",
  lodged: "Lodged with manufacturer",
  info_requested: "Manufacturer asked for info",
  rma_issued: "RMA issued",
  replacement_approved: "Replacement approved",
  rejected: "Rejected",
  shipped: "Replacement shipped",
  delivered: "Replacement delivered to site",
  return_install_booked: "Return install booked",
  installed: "Replacement installed",
  old_unit_returned: "Old unit returned",
  labour_claimed: "Labour claimed",
  client_invoiced: "Client invoiced",
  closed: "Closed",
};

/** Accepted spellings for states, so "replacement delivered to site" maps to delivered. */
export function parseState(raw: unknown): ClaimState | null {
  const t = String(raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((CLAIM_STATES as readonly string[]).includes(t)) return t as ClaimState;
  const alias: Record<string, ClaimState> = {
    replacement_delivered_to_site: "delivered",
    delivered_to_site: "delivered",
    replacement_delivered: "delivered",
    ack: "received_by_bot",
    received: "received_by_bot",
    approved: "replacement_approved",
    rma: "rma_issued",
  };
  return alias[t] || null;
}

export type ClaimPhoto = { slot: string; caption: string; photoId?: string; attachmentUuid?: string | null; url?: string | null };

export type WarrantyClaimV1 = {
  schema: "infinity.warranty.v1";
  claimId: string;
  /** Test claim (Office "Create test claim"): never written to ServiceM8. */
  isTest: boolean;
  job: { uuid: string; number: string };
  customer: { name: string; contact: string; phone: string; email: string; preferredChannel: string };
  site: string;
  installer: string;
  installJob: string;
  installDate: string;
  failureDate: string;
  attendanceDate: string;
  /** Same as attendanceDate (the tech's visit). */
  visitDate: string;
  tech: { name: string; ewLicence: string; saa: string };
  contractor: { name: string; licence: string };
  equipment: {
    type: string;
    make: string;
    brand: string;
    model: string;
    serial: string;
    ratedKw: string;
    phases: string;
    firmware: string;
    monitoring: { platform: string; plant: string; siteId: string; access: string };
    registered: string;
    inverter: { make: string; model: string; serial: string };
    battery: { make: string; model: string; serial: string; serials: string[]; kwh: string };
    location: string;
    covered: string;
    clearance: string;
    accessories: string[];
  };
  array: { panelMake: string; panelModel: string; panels: string; strings: string; layout: string };
  fault: { description: string; codes: string[]; external: string; externalNote: string; leadUp: string; troubleshooting: string; caseRef: string };
  tests: {
    strings: { n: number; vocV: string; iscA: string; polarity: string; irPosMohm: string; irNegMohm: string }[];
    irTestVoltage: string;
    acTerminalV: string;
    neContinuityOhm: string;
    acIrMohm: string;
    batteryDcV: string;
    meterTests: string;
    vdcStringsDisconnected: string;
  };
  photos: ClaimPhoto[];
  outcome: { action: string; safeToLeave: string; safeNote: string; customerTold: string; accessNotes: string; signedAt: string };
  eligibility: Eligibility;
  /** Evidence the brand asks for, and whether the form has it. */
  brandChecklist: { brand: string; complete: boolean; items: { key: string; label: string; provided: boolean }[] };
  eligibilityDetail: { summary: string; termYears: number | null; termNote: string; expiresOn: string | null; claimDeadline: string | null; warnings: string[] };
  brandRoute: { brand: string; route: string; claimWindow: string; preApproval: boolean; returnRule: string; labour: string; sources: string[] } | null;
  files: { pdf: string; json: string; pdfAttachmentUuid?: string; jsonAttachmentUuid?: string; pdfUrl?: string; jsonUrl?: string };
  status: "submitted";
  history: [];
  createdAt: string;
};

/** Photo slots in PDF order (the plate first). */
export const PHOTO_SLOTS: [string, string][] = [
  ["photo.plate", "Data plate"],
  ["photo.error", "Error screen / event log"],
  ["photo.wholeUnit", "Whole unit and surroundings"],
  ["photo.firmware", "Firmware / about screen"],
  ["photo.internal", "Wiring / terminals, covers off"],
  ["photo.isolators", "DC and AC isolators"],
  ["photo.switchboard", "Switchboard"],
  ["photo.battery", "Battery wiring / backup interface"],
  ["photo.damage", "Visible damage"],
  ["photo.acTerminal", "AC terminal voltage"],
  ["photo.ne", "N-E continuity"],
  ["photo.batteryDc", "Battery DC voltage"],
  ["photo.meter1", "Test meter"],
  ["photo.meter2", "Test meter 2"],
  ["photo.monitoring", "Monitoring screenshot"],
  ["photo.proof", "Proof of purchase / install"],
  ["photo.commissioning", "Signed commissioning report"],
  ["photo.extra1", "Extra photo"],
];

/** Deterministic claim id: the same job + item + failure date is the same claim (offline re-sends don't duplicate). */
export async function claimIdFor(jobUuid: string, values: Values): Promise<string> {
  const item = claimedItem(values);
  const key = [jobUuid, item.type, item.serial.toUpperCase(), isoFromAu(v(values, "failureDate"))].join("|");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`warranty:${key}`)));
  const h = [...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function claimJsonName(jobNumber: string): string {
  return `Warranty-Claim-${jobNumber.replace(/[^A-Za-z0-9_-]+/g, "") || "JOB"}.json`;
}

const CHECK_IDS: Record<string, string[]> = {
  proofOfPurchase: ["photo.proof"],
  firmware: ["firmware", "photo.firmware"],
  internalPhoto: ["photo.internal"],
  wholeUnitPhoto: ["photo.wholeUnit"],
  arrayDetails: ["panelMake", "panelQty", "stringLayout"],
  installLocation: ["location", "covered", "clearance"],
  stringTests: [],
  acTerminalPhoto: ["acVoltage", "photo.acTerminal"],
  nePhoto: ["neContinuity", "photo.ne"],
  vdcDisconnected: ["vdcDisconnected"],
  commissioningReport: ["photo.commissioning"],
};

export function brandChecklist(values: Values, today: string): WarrantyClaimV1["brandChecklist"] {
  const brand = brandFor(claimedItem(values).make);
  const open = new Set(warrantyCheck(values, today).map((i) => i.id));
  const items = [...requiredEvidence(values)].map((key) => {
    const ids = CHECK_IDS[key] || [];
    const provided = key === "stringTests" ? ![...open].some((id) => /^s\d+\.|^irVoltage$/.test(id)) : ids.every((id) => !open.has(id));
    return { key, label: EVIDENCE_LABELS[key as keyof typeof EVIDENCE_LABELS] || key, provided };
  });
  return { brand: brand?.name || claimedItem(values).make, complete: items.every((i) => i.provided), items };
}

export function buildClaim(input: {
  claimId: string;
  isTest?: boolean;
  job: { uuid: string; jobNumber: string; address: string; companyName: string };
  values: Values;
  photos: ClaimPhoto[];
  files: WarrantyClaimV1["files"];
  now: Date;
  today: string;
}): WarrantyClaimV1 {
  const { values } = input;
  const item = claimedItem(values);
  const brand = brandFor(item.make);
  const e = eligibilityFor(values, input.today);
  const strings: WarrantyClaimV1["tests"]["strings"] = [];
  const count = Math.min(MAX_STRINGS, Math.max(1, Number(v(values, "stringCount")) || 1));
  for (let n = 1; n <= count; n++) {
    const row = {
      n,
      vocV: v(values, `s${n}.vocMeasured`),
      iscA: v(values, `s${n}.iscMeasured`),
      polarity: v(values, `s${n}.polarity`),
      irPosMohm: v(values, `s${n}.irPos`),
      irNegMohm: v(values, `s${n}.irNeg`),
    };
    if (row.vocV || row.iscA || row.polarity || row.irPosMohm || row.irNegMohm) strings.push(row);
  }
  return {
    schema: "infinity.warranty.v1",
    claimId: input.claimId,
    isTest: !!input.isTest,
    job: { uuid: input.job.uuid, number: input.job.jobNumber },
    customer: {
      name: v(values, "clientName") || input.job.companyName,
      contact: v(values, "ownerName"),
      phone: v(values, "ownerPhone"),
      email: v(values, "ownerEmail"),
      preferredChannel: v(values, "preferredChannel").toLowerCase(),
    },
    site: v(values, "siteAddress") || input.job.address.replace(/\s*\n\s*/g, ", "),
    installer: v(values, "installer"),
    installJob: v(values, "installJob"),
    installDate: isoFromAu(v(values, "installDate")),
    failureDate: isoFromAu(v(values, "failureDate")),
    attendanceDate: isoFromAu(v(values, "attendanceDate")),
    visitDate: isoFromAu(v(values, "attendanceDate")),
    tech: { name: v(values, "techName"), ewLicence: v(values, "techLicence"), saa: v(values, "techSaa") },
    contractor: { name: "Infinity Electrical & Solar Pty Ltd", licence: company.contractorLicence },
    equipment: {
      type: item.type,
      make: item.make,
      brand: brand?.name || item.make,
      model: item.model,
      serial: item.serial,
      ratedKw: item.type === "Battery" ? "" : v(values, "inverterKw"),
      phases: v(values, "inverterPhases"),
      firmware: v(values, "firmware"),
      monitoring: { platform: v(values, "monitoring"), plant: v(values, "plantName"), siteId: v(values, "plantName"), access: v(values, "monitoringAccess") },
      registered: v(values, "registered"),
      inverter: { make: v(values, "inverterMake"), model: v(values, "inverterModel"), serial: v(values, "inverterSerial") },
      battery: {
        make: v(values, "batteryMake"),
        model: v(values, "batteryModel"),
        serial: v(values, "batterySerial"),
        serials: v(values, "batterySerial").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean),
        kwh: v(values, "batteryKwh"),
      },
      location: v(values, "location"),
      covered: v(values, "covered"),
      clearance: v(values, "clearance"),
      accessories: [...v(values, "accessories").split(";").map((s) => s.trim()).filter(Boolean), ...(values.accessories?.note?.trim() ? [values.accessories.note.trim()] : [])],
    },
    array: { panelMake: v(values, "panelMake"), panelModel: v(values, "panelModel"), panels: v(values, "panelQty"), strings: v(values, "stringCount"), layout: v(values, "stringLayout") },
    fault: {
      description: v(values, "faultDescription"),
      codes: v(values, "errorCodes").split(/[;,]/).map((s) => s.trim()).filter(Boolean),
      external: v(values, "externalCause"),
      externalNote: values.externalCause?.note?.trim() || "",
      leadUp: v(values, "leadUp"),
      troubleshooting: v(values, "troubleshooting"),
      caseRef: v(values, "caseRef"),
    },
    tests: {
      strings,
      irTestVoltage: v(values, "irVoltage"),
      acTerminalV: v(values, "acVoltage"),
      neContinuityOhm: v(values, "neContinuity"),
      acIrMohm: v(values, "acIrMohm"),
      batteryDcV: v(values, "batteryDcVoltageMeasured"),
      meterTests: v(values, "meterTests"),
      vdcStringsDisconnected: v(values, "vdcDisconnected"),
    },
    photos: input.photos,
    outcome: {
      action: v(values, "techAction"),
      safeToLeave: v(values, "safeToLeave"),
      safeNote: values.safeToLeave?.note?.trim() || "",
      customerTold: v(values, "customerTold"),
      accessNotes: v(values, "accessNotes"),
      signedAt: v(values, "signedAt"),
    },
    eligibility: e.eligibility,
    brandChecklist: brandChecklist(values, input.today),
    eligibilityDetail: { summary: e.summary, termYears: e.termYears, termNote: e.termNote, expiresOn: e.expiresOn || null, claimDeadline: e.claimDeadline || null, warnings: e.warnings },
    brandRoute: brand
      ? { brand: brand.name, route: brand.route, claimWindow: brand.claimWindowText, preApproval: brand.preApproval, returnRule: brand.returnRule || "", labour: brand.labour, sources: brand.sources }
      : null,
    files: input.files,
    status: "submitted",
    history: [],
    createdAt: input.now.toISOString(),
  };
}

/** Diary note on submit, in the spec's house style. */
export function submitNote(claim: WarrantyClaimV1): string {
  const e = claim.equipment;
  const what = [e.brand, e.model, e.serial && `S/N ${e.serial}`].filter(Boolean).join(" ");
  const installed = claim.installDate ? ` installed ${auFromIso(claim.installDate)}` : "";
  const elig = claim.eligibilityDetail.summary.replace(/^In warranty \((.*)\)$/, "in warranty, $1").replace(/^Expired/, "expired");
  const fault = [claim.fault.codes.join(", "), claim.fault.description.split(/[.\n]/)[0]].filter(Boolean).join(" ").slice(0, 160);
  const safe = claim.outcome.safeToLeave === "Yes" ? "safe" : `NOT safe${claim.outcome.safeNote ? ` (${claim.outcome.safeNote})` : ""}`;
  const next = claim.brandRoute
    ? `Next: Warranty bot lodges with ${claim.brandRoute.brand}${claim.eligibilityDetail.claimDeadline ? ` (deadline ${auFromIso(claim.eligibilityDetail.claimDeadline)})` : ""}.`
    : "Next: Warranty bot checks who to lodge with.";
  const lines = [
    `WARRANTY CLAIM submitted: ${what}${installed} (${elig}). Fault: ${fault}. Unit ${claim.outcome.action.toLowerCase().replace(/\s*\(safe\)$/, "")}, ${safe}. ${next}`,
    `Claim ${claim.claimId.slice(0, 8)} | Files: ${claim.files.pdf}, ${claim.files.json}`,
  ];
  for (const w of claim.eligibilityDetail.warnings) lines.push(`! ${w}`);
  return lines.join("\n");
}

export type StatusInput = { state: ClaimState; note?: string; rma?: string; tracking?: string; eta?: string; invoice_ref?: string; next_action?: string };

export function statusNote(claim: { claimId: string; equipment: { brand: string; model: string; serial: string } }, s: StatusInput, actor: string): string {
  const e = claim.equipment;
  const parts = [
    `WARRANTY ${STATE_LABELS[s.state].toUpperCase()}: ${[e.brand, e.model, e.serial && `S/N ${e.serial}`].filter(Boolean).join(" ")}.`,
    s.note?.trim() || "",
    s.rma ? `RMA ${s.rma}.` : "",
    s.tracking ? `Tracking ${s.tracking}.` : "",
    s.eta ? `ETA ${s.eta}.` : "",
    s.invoice_ref ? `Invoice ref ${s.invoice_ref}.` : "",
    s.next_action ? `Next: ${s.next_action}` : "",
    s.state === "delivered" ? "Office: book the return install." : "",
  ].filter(Boolean);
  return `${parts.join(" ")}\n(${actor}, claim ${claim.claimId.slice(0, 8)})`;
}
