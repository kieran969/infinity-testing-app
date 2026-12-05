import { getForm } from "./load";
import { meterProblem, nmiProblem } from "@/lib/parse/site-ids";
import { dynamicLimits, limitWarning } from "./derive";
import { flattenFields, signageFor, type FlatField } from "./load";
import type { FieldDef, FieldValue, SheetDraft, SignageSectionState } from "./types";

/** NMI / meter number format checks (red, blocks the save until fixed or N/A with a reason). */
export function siteIdProblem(fieldId: string, raw: string): string | null {
  if (!raw.trim() || raw.trim() === "na") return null;
  if (fieldId === "nmi") return nmiProblem(raw);
  if (fieldId === "meterNumber") return meterProblem(raw);
  return null;
}

export type Issue = {
  id: string;
  sectionId: string;
  sectionTitle: string;
  label: string;
  message: string;
  kind: "missing" | "warning" | "confirm";
};

function siblingValue(values: Record<string, FieldValue | undefined>, flat: FlatField, fieldId: string): string {
  const id = flat.repeatIndex ? `s${flat.repeatIndex}.${fieldId}` : fieldId;
  return values[id]?.value ?? "";
}

export function rangeWarning(field: FieldDef, raw: string, expectedRaw?: string): string | null {
  if (raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const unit = field.unit ? ` ${field.unit}` : "";
  if (field.minOk != null && n < field.minOk) {
    return `Out of range: ${raw}${unit}, min ${field.minOk}${unit}`;
  }
  if (field.maxOk != null && n > field.maxOk) {
    return `Out of range: ${raw}${unit}, max ${field.maxOk}${unit}`;
  }
  if (field.tolerancePercent != null && field.expectedField && expectedRaw) {
    const exp = Number(expectedRaw);
    if (Number.isFinite(exp) && exp !== 0) {
      const diff = (Math.abs(n - exp) / Math.abs(exp)) * 100;
      if (diff > field.tolerancePercent) {
        return `Out of range: ${raw}${unit}, ${diff.toFixed(1)}% from expected ${exp}${unit} (limit ${field.tolerancePercent}%)`;
      }
    }
  }
  return null;
}

/** Template limits plus limits that come from the data plate (expected Voc ±5%, inverter maximums, battery window). */
export function fieldWarning(
  field: FieldDef,
  id: string,
  raw: string,
  values: Record<string, FieldValue | undefined>,
  expectedRaw?: string,
): string | null {
  if (field.type !== "number" || !raw || raw === "na") return null;
  return rangeWarning(field, raw, expectedRaw) || limitWarning(dynamicLimits(id, values), raw, field.unit);
}

function fieldRequiredMessage(field: FieldDef): string {
  if (field.type === "signature") return "Signature required";
  return "Required";
}

function isFilled(field: FieldDef, value: FieldValue | undefined): boolean {
  const v = value?.value?.trim() ?? "";
  if (field.type === "passfail") {
    if (v === "pass" || v === "fail") return true;
    if (v === "na" && field.allowNa) return !!value?.naReason?.trim();
    return false;
  }
  if (field.type === "signature") return v.startsWith("data:image");
  if (field.type === "multi") return v.length > 0 || !!value?.note?.trim();
  if (v === "na" && field.allowNa) return !!value?.naReason?.trim();
  return v.length > 0;
}

export function issuesForDraft(draft: Pick<SheetDraft, "templateId" | "values" | "signage">, vision: "none" | "mock" | "openai" | "anthropic"): Issue[] {
  const issues: Issue[] = [];
  const flats = flattenFields(draft.templateId, draft.values);
  let anyFail = false;
  let anyWarn = false;
  const hasResult = flats.some((flat) => flat.id === "overallResult");
  const push = (flat: FlatField, label: string, message: string, kind: Issue["kind"] = "missing") =>
    issues.push({ id: flat.id, sectionId: flat.section.id, sectionTitle: flat.section.title, label, message, kind });
  let residualHigh: FlatField | null = null;
  let anyBad = false;

  for (const flat of flats) {
    const value = draft.values[flat.id];
    const label = flat.repeatIndex ? `${flat.section.repeat?.label || "Item"} ${flat.repeatIndex} — ${flat.field.label}` : flat.field.label;
    if (flat.field.required && !isFilled(flat.field, value)) {
      const na = (value?.value || "").trim() === "na";
      issues.push({
        id: flat.id,
        sectionId: flat.section.id,
        sectionTitle: flat.section.title,
        label,
        message: na ? "N/A needs a reason" : fieldRequiredMessage(flat.field),
        kind: "missing",
      });
    }
    const idProblem = siteIdProblem(flat.field.id, value?.value || "");
    if (idProblem) push(flat, label, idProblem);
    if (value?.source && value.confirmed !== true && (value.value || "").trim() !== "") {
      issues.push({
        id: flat.id,
        sectionId: flat.section.id,
        sectionTitle: flat.section.title,
        label,
        message: "Confirm this value",
        kind: "confirm",
      });
    }
    if (flat.field.type === "passfail" && value?.value === "fail") {
      anyFail = true;
      if (flat.field.failNote && !value.note?.trim()) {
        issues.push({
          id: flat.id,
          sectionId: flat.section.id,
          sectionTitle: flat.section.title,
          label,
          message: "Add a note for this fail.",
          kind: "missing",
        });
      }
    }
    if (flat.field.noteRequired && (value?.value === "pass" || value?.value === "fail") && !value.note?.trim()) {
      issues.push({
        id: flat.id,
        sectionId: flat.section.id,
        sectionTitle: flat.section.title,
        label,
        message: "Note required",
        kind: "missing",
      });
    }
    const raw = (value?.value || "").trim();
    if (flat.field.type === "choice" && raw && flat.field.badValues?.includes(raw)) {
      if (flat.field.id !== "proceed") anyBad = true;
      if (!value?.note?.trim() && flat.field.id !== "proceed") push(flat, label, `Answered ${raw}: add a note on what you will do.`);
    }
    if (flat.field.type === "choice" && flat.field.id.endsWith(".after") && (raw === "High" || raw === "Extreme")) residualHigh = residualHigh || flat;
    if (flat.field.photoPrompt && !value?.photoDataUrl) {
      push(flat, label, "Photo not added. The report will show it as not supplied.", "warning");
    }
    if (flat.field.type === "number" && value?.value && value.value !== "na") {
      const expected = flat.field.expectedField
        ? siblingValue(draft.values, flat, flat.field.expectedField)
        : undefined;
      const warn = fieldWarning(flat.field, flat.id, value.value, draft.values, expected);
      if (warn) {
        anyWarn = true;
        issues.push({
          id: flat.id,
          sectionId: flat.section.id,
          sectionTitle: flat.section.title,
          label,
          message: warn,
          kind: "warning",
        });
      }
    }
  }

  for (const section of signageFor(draft.templateId)) {
    const state: SignageSectionState | undefined = draft.signage[section.id];
    const photos = (state?.photos || []).filter((photo) => photo.dataUrl || photo.attachmentId);
    if (photos.length === 0) continue;
    const base = {
      id: `signage.${section.id}`,
      sectionId: "signage",
      sectionTitle: "Mandatory signage & labels",
      label: section.title,
    };
    if (state?.ai?.overall === "needs_attention" && !state.overrideNote?.trim()) {
      issues.push({
        ...base,
        message: "Needs attention — add an override note",
        kind: "missing",
      });
    }
  }

  const proceed = flats.find((flat) => flat.field.id === "proceed");
  if (proceed && residualHigh) {
    const flat = residualHigh as FlatField;
    const hazard = flats.find((item) => item.id === flat.id.replace(/\.after$/, ".present"));
    push(flat, hazard?.field.label || flat.field.label, "Risk after controls is still High. Add controls, or stop work and report it.");
  }
  if (proceed && draft.values.proceed?.value === "Yes" && (residualHigh || anyBad)) {
    push(proceed, proceed.field.label, "Cannot be Yes while a check is No or a risk is still High.");
  }
  if (proceed && draft.values.proceed?.value === "No" && !draft.values.proceed.note?.trim()) {
    push(proceed, proceed.field.label, "Not safe to proceed: say why and who you reported it to.");
  }
  // Form-level rules from the registry (e.g. NOC contacts, eNotice number format).
  const formDef = getForm(draft.templateId);
  for (const extra of formDef?.check?.(draft.values) || []) {
    const flat = flats.find((f) => f.id === extra.id);
    if (!flat || issues.some((x) => x.id === extra.id && x.kind === "missing")) continue;
    push(flat, flat.field.label, extra.message);
  }
  if (!hasResult) return issues;

  const overall = draft.values.overallResult?.value;
  const defects = draft.values.defects?.value?.trim() ?? "";
  if (overall === "pass" && anyFail) {
    issues.push({
      id: "overallResult",
      sectionId: "completion",
      sectionTitle: "Result, defects and signature",
      label: "Overall result",
      message: "A test is Fail. Overall result cannot be Pass.",
      kind: "missing",
    });
  }
  if ((overall === "fail" || anyFail || anyWarn) && defects.length === 0) {
    issues.push({
      id: "defects",
      sectionId: "completion",
      sectionTitle: "Result, defects and signature",
      label: "Defects and comments",
      message: anyFail || overall === "fail"
        ? "Record the defects before saving."
        : "A reading is outside the flagged range. Comment on it, or correct the value.",
      kind: "missing",
    });
  }
  if (overall === "pass" && !anyFail && !anyWarn && defects.length === 0) {
    issues.push({
      id: "defects",
      sectionId: "completion",
      sectionTitle: "Result, defects and signature",
      label: "Defects and comments",
      message: "Write None if there are no defects.",
      kind: "missing",
    });
  }

  return issues;
}

export function blockingIssues(issues: Issue[]): Issue[] {
  return issues.filter((i) => i.kind === "missing" || i.kind === "confirm");
}

export function issuesById(issues: Issue[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const issue of issues) {
    if (issue.kind === "warning" && map[issue.id]) continue;
    if (!map[issue.id] || issue.kind !== "warning") map[issue.id] = issue.message;
  }
  return map;
}

/** Required answers recorded, not including optional photos. */
export function requiredProgress(
  draft: Pick<SheetDraft, "templateId" | "values" | "signage">,
): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const flat of flattenFields(draft.templateId, draft.values)) {
    if (!flat.field.required) continue;
    total += 1;
    const value = draft.values[flat.id];
    if (!isFilled(flat.field, value)) continue;
    if (value?.source && value.confirmed !== true) continue;
    if (flat.field.noteRequired && (value?.value === "pass" || value?.value === "fail") && !value.note?.trim()) continue;
    done += 1;
  }
  return { done, total };
}
