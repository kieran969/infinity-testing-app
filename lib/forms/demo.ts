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
export function applyFormDemoFill(draft: SheetDraft, signature: string, person: StaffMember | undefined = exampleRoster[0]): SheetDraft {
  const values: Record<string, FieldValue> = fillStaffDefaults(flattenFields(draft.templateId, draft.values), { ...draft.values }, person);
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
