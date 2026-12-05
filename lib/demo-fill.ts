import { flattenFields, signageFor } from "@/lib/sheets/load";
import { rangeWarning } from "@/lib/sheets/validate";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";
import { exampleRoster, fillStaffDefaults, type StaffMember } from "@/lib/staff";

const PARALLEL_NOTE =
  "Checked with the grid connected and again in backup. One MEN at the main switchboard. No second neutral-earth link from the inverter or battery.";

function stamp(): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}T${p(now.getHours())}:${p(now.getMinutes())}`;
}

/** Mock-mode helper. Does not invent measured readings. Empty checks become Pass, empty numbers become N/A with a reason. */
export function applyDemoFill(draft: SheetDraft, signature: string, person: StaffMember | undefined = exampleRoster[0]): SheetDraft {
  const values: Record<string, FieldValue> = fillStaffDefaults(flattenFields(draft.templateId, draft.values), { ...draft.values }, person);
  for (const flat of flattenFields(draft.templateId, values)) {
    const current = values[flat.id] || { value: "" };
    if (current.source && current.value.trim() && current.value !== "na") {
      values[flat.id] = { ...current, confirmed: true };
    }
    if (current.value.trim()) continue;
    const field = flat.field;
    if (field.type === "signature") {
      values[flat.id] = { value: signature, confirmed: true };
      continue;
    }
    if (field.type === "date") {
      values[flat.id] = { value: stamp(), confirmed: true };
      continue;
    }
    if (field.id === "overallResult" || field.id === "defects") continue;
    if (field.id === "recommendations") {
      values[flat.id] = { value: "None. Keep panels clear of shade and have the system serviced every 12 months.", confirmed: true };
      continue;
    }
    if (field.type === "passfail") {
      values[flat.id] = {
        ...current,
        value: "pass",
        note: field.noteRequired ? PARALLEL_NOTE : current.note,
        confirmed: true,
      };
      continue;
    }
    if (field.type === "select" && field.options?.length) {
      values[flat.id] = { ...current, value: field.options[0], confirmed: true };
      continue;
    }
    if (field.allowNa) {
      values[flat.id] = { ...current, value: "na", naReason: "Not recorded on this visit", confirmed: true };
      continue;
    }
  }

  let fail = false;
  let warn = false;
  for (const flat of flattenFields(draft.templateId, values)) {
    const value = values[flat.id];
    if (value?.value === "fail") fail = true;
    if (flat.field.type === "number" && value?.value && value.value !== "na") {
      const expectedId = flat.field.expectedField
        ? flat.repeatIndex
          ? `s${flat.repeatIndex}.${flat.field.expectedField}`
          : flat.field.expectedField
        : "";
      if (rangeWarning(flat.field, value.value, expectedId ? values[expectedId]?.value : undefined)) warn = true;
    }
  }
  values.overallResult = { value: fail ? "fail" : "pass", confirmed: true };
  if (!(values.defects?.value || "").trim()) {
    values.defects = {
      value: warn
        ? "String Voc is more than 5% from the STC expected value. Polarity and connections checked. Reading left as measured."
        : fail
          ? "See failed items."
          : "None",
      confirmed: true,
    };
  }

  const signage = { ...draft.signage };
  for (const section of signageFor(draft.templateId)) {
    const state = signage[section.id] || { photos: [] };
    if (state.ai?.overall === "needs_attention" && !state.overrideNote?.trim()) {
      signage[section.id] = {
        ...state,
        overrideNote: "Checked on site. Labels that are missing or unreadable will be replaced before handover.",
      };
    } else if (!state.ai && !state.manualTick && !state.manualNa) {
      signage[section.id] = { ...state, manualTick: true, manualNote: "Checked against the list on site." };
    }
  }
  return { ...draft, values, signage, updatedAt: new Date().toISOString() };
}
