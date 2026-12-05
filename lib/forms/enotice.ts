import { nocSections, pnState } from "@/config/forms/noc-esc";
import { company } from "@/config/company";
import { fieldVisible } from "@/lib/sheets/load";
import { meterProblem, nmiProblem } from "@/lib/parse/site-ids";
import type { FieldValue, SectionDef } from "@/lib/sheets/types";

/**
 * eNotice lodgement pack: every NOC (and ESC) field in the order the eNotice portal asks for it.
 * Built from the NOC & ESC form values. Nothing here talks to eNotice.
 */

export const ENOTICE_GUIDE = "https://www.wa.gov.au/system/files/2025-11/enotice_guide_electrical.pdf";
export const ENOTICE_LOGIN = "https://www.wa.gov.au/service/business-support/business-registration-and-licensing/using-electrical-enotice";

export type PackField = {
  id: string;
  label: string;
  enoticeLabel: string;
  value: string;
  required: boolean;
  /** False when eNotice hides the question for these answers (e.g. retailer on an existing supply). */
  applies: boolean;
  source?: string;
};

export type PackScreen = {
  flow: "Preliminary Notice" | "Notice of Completion" | "Electrical Safety Certificate";
  step: number;
  screen: string;
  guidePage?: number;
  note?: string;
  fields: PackField[];
  action?: string;
};

export type EnoticePack = {
  schema: "infinity.enotice-pack/1";
  status: "NOT LODGED";
  preparedAt: string;
  job: { number: string; address: string };
  contractor: { name: string; licence: string };
  nmi?: { value: string; problem?: string; note: string };
  guide: string;
  screens: PackScreen[];
  warnings: string[];
};

type Values = Record<string, FieldValue | undefined>;
const FLOW = { PN: "Preliminary Notice", NOC: "Notice of Completion", ESC: "Electrical Safety Certificate" } as const;

function display(value: FieldValue | undefined): string {
  const v = (value?.value || "").trim();
  if (v === "na") return `Not available${value?.note ? `: ${value.note}` : ""}`;
  return v;
}

function packFields(section: SectionDef, values: Values): PackField[] {
  const sectionOn = fieldVisible(section, values as Record<string, FieldValue>);
  return section.fields
    .filter((f) => !f.notEnotice && f.type !== "signature")
    .map((f) => {
      const applies = sectionOn && fieldVisible(f, values as Record<string, FieldValue>);
      return {
        id: f.id,
        label: f.label,
        enoticeLabel: f.enotice || f.label,
        value: applies ? display(values[f.id]) : "",
        required: !!f.required && applies,
        applies,
        ...(values[f.id]?.source?.label ? { source: values[f.id]!.source!.label } : {}),
      };
    });
}

const section = (id: string) => nocSections.find((s) => s.id === id)!;

export function buildEnoticePack(input: { jobNumber: string; address: string; values: Values; when?: Date }): EnoticePack {
  const { values } = input;
  const v = (id: string) => display(values[id]);
  const screens: PackScreen[] = [];
  let step = 0;
  const add = (flow: PackScreen["flow"], screen: string, fields: PackField[], extra: Partial<PackScreen> = {}) =>
    screens.push({ flow, step: ++step, screen, fields, ...extra });

  const pn = pnState(v("pnStatus"));
  const pnLodged = pn === "lodged";
  const eNo = v("pnNumber");
  // A. Preliminary Notice: lodged before work starts. If it already exists, check these against it ("Amend" if they differ).
  for (const id of ["noc-contractor", "noc-type", "noc-meter", "noc-location", "noc-network", "noc-contacts", "noc-installation", "noc-details", "noc-generators", "noc-scope", "noc-items", "noc-description", "noc-general"]) {
    const s = section(id);
    add(FLOW.PN, s.enotice?.screen || s.title, packFields(s, values), {
      guidePage: s.enotice?.guidePage,
      note:
        [
          s.enotice?.note,
          id === "noc-contractor" && pnLodged ? `Preliminary Notice ${eNo || "(number missing)"} already lodged: open it from Past Lodgements and check these screens match; use Amend if not.` : "",
          id === "noc-contractor" && pn === "new" ? "Not lodged yet: Main Menu > Lodge Preliminary Notice, then fill screens 1-13 below. eNotice gives the E number when you lodge." : "",
          id === "noc-contractor" && pn === "none" ? "Preliminary Notice not required: these details are entered on the NOC instead (tick 'Preliminary Notice not required')." : "",
        ]
          .filter(Boolean)
          .join(" ") || undefined,
    });
  }
  add(FLOW.PN, "Review and Certify", [], {
    guidePage: 25,
    action: pnLodged
      ? "Already lodged. Do not lodge a second Preliminary Notice."
      : pn === "none"
        ? "No Preliminary Notice: go straight to the Notice of Completion."
        : "Lodge Preliminary Notice (Nominee checks every screen first). Then write the E number eNotice gives you on the ServiceM8 job (diary note) and on this pack: ____________. The NOC and ESC below are lodged under that same E number.",
  });

  // B. Notice of Completion
  const pnSec = section("noc-pn");
  const pnScreen = packFields(pnSec, values);
  const numberField = pnScreen.find((f) => f.id === "pnNumber");
  if (numberField && pn === "new" && !numberField.value) {
    numberField.value = "E number from the Preliminary Notice just lodged (step A)";
    numberField.required = true;
  }
  add(FLOW.NOC, "Preliminary Notice Details", pnScreen, {
    guidePage: 26,
    note: pn === "none" ? "Tick 'Preliminary Notice not required'." : "Enter the PN number and press Search; eNotice copies the PN details into the NOC.",
  });
  const newInstall = v("energisedBefore") === "No";
  add(
    FLOW.NOC,
    "Retailer Reference",
    [
      { id: "retailerName", label: "Electricity retailer", enoticeLabel: "Retailer Name", value: newInstall ? v("retailerName") : "", required: newInstall, applies: newInstall },
      { id: "customerRef", label: "Customer reference number", enoticeLabel: "Customer Reference Number", value: newInstall ? v("customerRef") : "", required: newInstall, applies: newInstall },
    ],
    { guidePage: 27, note: "Only asked for New Installations (the NOC cannot be lodged without it)." },
  );
  add(FLOW.NOC, "Certification of Electrical Installing Work", packFields(section("noc-certify"), values), {
    guidePage: 28,
    note: `Upload the test report and a switchboard photo if wanted. Electrician: pick from the list, else type the licence number.`,
  });
  add(FLOW.NOC, "Review and Certify", [], { guidePage: 29, action: "Lodge Notice of Completion (Nominee checks every screen first). Due within 3 working days of completing the work (r.52)." });

  // C. Electrical Safety Certificate
  const esc = section("esc-details");
  const escFields = packFields(esc, values);
  if (!escFields[0].value) escFields[0].value = eNo ? `${eNo} (same E number as the PN/NOC)` : pn === "none" ? "" : "Same E number as the PN/NOC";
  add(FLOW.ESC, "Notice of Completion Details", escFields.slice(0, 1), { guidePage: 30, note: "Lodge the ESC after the NOC so it shares the E number." });
  add(FLOW.ESC, "Details of RCD Protection", escFields.slice(1, 3), { guidePage: 31 });
  add(FLOW.ESC, "Defect Details", escFields.slice(3), { guidePage: 32 });
  add(FLOW.ESC, "Review and Certify", [], {
    guidePage: 33,
    action: "Lodge Electrical Safety Certificate (Nominee checks every screen first). Due within 28 days (r.52B). eNotice emails it to the customer only if their email is in Contact Details; otherwise give them a copy.",
  });

  const warnings: string[] = [];
  const nmi = v("nmi");
  const nmiIssue = nmi && nmi !== "Not available" ? nmiProblem(nmi) : null;
  if (nmiIssue) warnings.push(`NMI: ${nmiIssue}`);
  const meter = (values.meterNumber?.value || "").trim();
  const meterIssue = meter && meter !== "na" ? meterProblem(meter) : null;
  if (meterIssue) warnings.push(`Meter number: ${meterIssue}`);
  for (const s of screens) for (const f of s.fields) if (f.required && !f.value) warnings.push(`${s.screen}: "${f.enoticeLabel}" is empty.`);

  return {
    schema: "infinity.enotice-pack/1",
    status: "NOT LODGED",
    preparedAt: (input.when || new Date()).toISOString(),
    job: { number: input.jobNumber, address: input.address.replace(/\s*\n\s*/g, ", ") },
    contractor: { name: v("contractorName") || "Infinity Electrical & Solar Pty Ltd", licence: v("contractorLicence") || company.contractorLicence },
    ...(nmi ? { nmi: { value: nmi, ...(nmiIssue ? { problem: nmiIssue } : {}), note: "Not an eNotice field; for Infinity's records. eNotice validates the meter number." } } : {}),
    guide: ENOTICE_GUIDE,
    screens,
    warnings,
  };
}

/** Diary note for the NOC & ESC save. */
export function nocNote(input: { jobNumber: string; address: string; values: Values; files: string[] }): string {
  const v = (id: string) => display(input.values[id]);
  return [
    "NOC/ESC prepared, NOT yet lodged",
    `Job ${input.jobNumber} — ${input.address.replace(/\s*\n\s*/g, ", ")}`,
    `Preliminary Notice: ${pnState(v("pnStatus")) === "lodged" ? v("pnNumber") || "number missing" : pnState(v("pnStatus")) === "none" ? "not required" : v("pnNumber") ? `lodged as ${v("pnNumber")}` : "NOT lodged yet - lodge it first, then add the E number here"}`,
    `Meter: ${v("meterNumber") || "-"}${v("nmi") ? ` · NMI: ${v("nmi")}` : ""}`,
    v("workDescription") ? `Work: ${v("workDescription").slice(0, 200)}` : "",
    v("ewName") ? `Tested by: ${v("ewName")}${v("ewLicence") ? ` (${v("ewLicence")})` : ""} on ${v("dateTested") || "-"}` : "",
    `Files: ${input.files.join(", ")}`,
    "Next: lodge NOC in eNotice within 3 working days of completion (r.52), then the ESC within 28 days (r.52B). The ESC PDF here is a draft and is not valid until lodged in eNotice.",
  ]
    .filter(Boolean)
    .join("\n");
}
