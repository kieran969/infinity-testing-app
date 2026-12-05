import { flattenFields } from "@/lib/sheets/load";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";
import { exampleRoster, fillStaffDefaults, type StaffMember } from "@/lib/staff";

/** Demo answers that differ from "Yes / first option" (NOC & ESC questions where Yes means a problem). */
const PREFER: Record<string, string> = {
  temporarySupply: "No",
  consumerMains: "No",
  nonCompliant: "No",
  notResponsible: "No",
  networkAttendance: "No",
  hazardousAreas: "No",
  connected: "Yes",
  installedMeter: "No",
  scopeOther: "No",
  genCount: "2",
  inverterCapacity: "6",
};

const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/** Mock-mode helper for the Take 5s: answers every empty item with a sensible safe answer. Two hazards marked present. */
/** Fake GoodWe claim for the Warranty Claim demo fill (mock mode only). */
const WARRANTY_DEMO: Record<string, string> = {
  ownerName: "Alex Sample",
  ownerPhone: "0400 000 000",
  ownerEmail: "alex.sample@example.com",
  installer: "Infinity",
  installJob: "9120",
  installDate: "12/03/2022",
  faultyItem: "Inverter",
  inverterMake: "GoodWe",
  inverterModel: "GW5000-NS",
  inverterSerial: "55000NSU000DEMO",
  inverterKw: "5",
  inverterPhases: "1",
  firmware: "ARM 15, DSP 08",
  monitoring: "SEMS",
  plantName: "Sample Wattle Way",
  registered: "No",
  panelMake: "Jinko",
  panelModel: "Tiger Neo 440",
  panelQty: "16",
  stringCount: "2",
  stringLayout: "8+8",
  location: "Outdoor",
  covered: "Shaded / covered",
  clearance: ">0.6 m",
  faultDescription: "No generation since Monday. Isolation alarm every morning, clears by midday.",
  errorCodes: "F23 Isolation fault",
  leadUp: "Heavy rain on the weekend.",
  troubleshooting: "Isolator cycle and restart: alarm returns. IR tested both strings: string 1 low on + to earth.",
  externalCause: "No",
  "s1.vocMeasured": "410",
  "s1.iscMeasured": "9.8",
  "s1.polarity": "pass",
  "s1.irPos": "0.4",
  "s1.irNeg": "12",
  "s2.vocMeasured": "409",
  "s2.iscMeasured": "9.7",
  "s2.polarity": "pass",
  "s2.irPos": "40",
  "s2.irNeg": "40",
  irVoltage: "500 V",
  acVoltage: "242",
  neContinuity: "0.3",
  techAction: "Left isolated (safe)",
  safeToLeave: "Yes",
  customerTold: "Yes",
  preferredChannel: "Both",
  accessNotes: "Side gate, dog inside. Weekdays after 9am.",
};
const WARRANTY_DEMO_PHOTOS = ["photo.plate", "photo.error", "photo.wholeUnit"];

export function applyFormDemoFill(draft: SheetDraft, signature: string, person: StaffMember | undefined = exampleRoster[0]): SheetDraft {
  const values: Record<string, FieldValue> = fillStaffDefaults(flattenFields(draft.templateId, draft.values), { ...draft.values }, person);
  if (draft.templateId === "warranty-claim") {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const day = (offset: number) => {
      const x = new Date(d.getTime() - offset * 86400000);
      return `${p(x.getDate())}/${p(x.getMonth() + 1)}/${x.getFullYear()}`;
    };
    for (const [id, value] of Object.entries({ ...WARRANTY_DEMO, attendanceDate: day(0), failureDate: day(4) })) if (!values[id]?.value?.trim()) values[id] = { value, confirmed: true };
    for (const id of WARRANTY_DEMO_PHOTOS) if (!values[id]?.photoDataUrl) values[id] = { value: values[id]?.value || "Sample photo", photoDataUrl: signature, confirmed: true };
  }
  let presentCount = 0;
  // Two passes so fields revealed by an answer (showIf) are filled too.
  for (let pass = 0; pass < 3; pass++) {
    for (const flat of flattenFields(draft.templateId, values)) {
      const current = values[flat.id];
      if (current?.value?.trim() || (flat.field.type === "multi" && current?.note)) continue;
      const f = flat.field;
      if (PREFER[flat.id] && (f.required || f.type === "choice")) {
        values[flat.id] = { value: PREFER[flat.id], confirmed: true };
        continue;
      }
      if (f.placeholder === "dd/mm/yyyy" && f.required) {
        values[flat.id] = { value: today(), confirmed: true };
        continue;
      }
      if (flat.id.endsWith(".present")) {
        const yes = presentCount < 2;
        if (yes) {
          presentCount++;
        }
        values[flat.id] = { value: yes ? "Yes" : "No", confirmed: true };
      } else if (flat.id.endsWith(".before")) values[flat.id] = { value: "Medium", confirmed: true };
      else if (flat.id.endsWith(".after")) values[flat.id] = { value: "Low", confirmed: true };
      else if (f.type === "multi") values[flat.id] = { value: (f.options || []).slice(0, 2).join("; "), note: f.options?.length ? "" : "Work area kept clear", confirmed: true };
      else if (f.type === "choice") {
        const opts = f.options || [];
        const pick = flat.id === "permit.required" || flat.id === "swms.highRisk" || flat.id === "wah.required" ? "No" : opts.includes("Yes") ? "Yes" : opts[0];
        values[flat.id] = { value: pick, confirmed: true };
      } else if (f.type === "signature" && f.required) values[flat.id] = { value: signature, confirmed: true };
      else if (f.required && f.type === "date") {
        const d = new Date();
        const p = (n: number) => String(n).padStart(2, "0");
        values[flat.id] = { value: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`, confirmed: true };
      } else if (f.required && f.type === "number") values[flat.id] = { value: String(f.minOk ?? 1), confirmed: true };
      else if (f.required) values[flat.id] = { value: f.placeholder && !/</.test(f.placeholder) ? f.placeholder : "Sample entry", confirmed: true };
    }
  }
  for (const [id, value] of Object.entries(values)) if (value.source && value.value) values[id] = { ...value, confirmed: true };
  return { ...draft, values, updatedAt: new Date().toISOString() };
}
