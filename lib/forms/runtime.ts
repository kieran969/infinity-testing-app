import { FORMS, type FormDefinition, type FormJob } from "@/config/forms";
import { flattenFields, getForm } from "@/lib/sheets/load";
import type { FieldValue } from "@/lib/sheets/types";
import { staffLine } from "@/lib/staff";
import { descriptionSiteItems } from "@/lib/parse/notes";
import { parseSiteIds } from "@/lib/parse/site-ids";

const p2 = (n: number) => String(n).padStart(2, "0");

export function auDate(when: Date): string {
  return `${p2(when.getDate())}/${p2(when.getMonth() + 1)}/${when.getFullYear()}`;
}

export function localStamp(when: Date): string {
  return `${when.getFullYear()}-${p2(when.getMonth() + 1)}-${p2(when.getDate())}T${p2(when.getHours())}:${p2(when.getMinutes())}`;
}

/** Starting values for a form: job details from ServiceM8, tech from this phone, date and time now. */
export function startValues(
  form: FormDefinition,
  job: FormJob,
  profile: { id?: string; name?: string; licence?: string; saa?: string },
  now = new Date(),
  /** Latest test sheet / report for this job on this phone, for forms with fromTest. */
  related?: { label: string; values: Record<string, FieldValue | undefined> },
): Record<string, FieldValue> {
  const fromJob = form.prefill ? form.prefill(job) : {};
  const ids = new Set(form.sections.flatMap((s) => s.fields.map((f) => f.id)));
  const out: Record<string, FieldValue> = {
    jobNumber: { value: job.jobNumber, confirmed: true },
    clientName: { value: job.companyName, confirmed: true },
    siteAddress: { value: job.address.replace(/\s*\n\s*/g, ", "), confirmed: true },
  };
  const jobSource = { kind: "job" as const, label: `ServiceM8 job ${job.jobNumber}`, confidence: "high" as const };
  for (const [id, value] of Object.entries(fromJob)) {
    if (!value) continue;
    out[id] = { value, confirmed: true, source: jobSource };
  }
  if (job.contact) {
    const contactSource = { kind: "job" as const, label: `ServiceM8 job contact (${job.jobNumber})`, confidence: "high" as const };
    for (const [id, value] of [["ownerName", job.contact.name], ["ownerPhone", job.contact.phone], ["ownerEmail", job.contact.email]]) {
      if (value && ids.has(id) && out[id]?.value === value) out[id] = { value, confirmed: true, source: contactSource };
    }
  }
  const companySource = { kind: "company" as const, label: "Company details", confidence: "high" as const };
  for (const [id, value] of Object.entries(form.companyValues?.() || {})) if (value && ids.has(id)) out[id] = { value, confirmed: true, source: companySource };
  const usual = { kind: "calculated" as const, label: "Usual answer, check it", confidence: "medium" as const };
  for (const [id, value] of Object.entries(form.defaults?.(job) || {})) if (value && ids.has(id) && !out[id]?.value) out[id] = { value, confirmed: false, source: usual };
  if (form.fromTest && related) {
    const testSource = { kind: "document" as const, label: related.label, confidence: "high" as const };
    for (const [id, value] of Object.entries(form.fromTest(related.values))) {
      if (value && ids.has(id)) out[id] = { value, confirmed: true, source: testSource };
    }
  }
  // NMI and meter number always live in the job description.
  const descSource = (excerpt: string) => ({ kind: "job" as const, label: "From job description", excerpt, confidence: "high" as const });
  for (const item of descriptionSiteItems(job.description)) {
    if (ids.has(item.key)) out[item.key] = { value: item.value, confirmed: true, source: descSource(item.excerpt) };
  }
  const rrn = parseSiteIds(job.description).retailerRef;
  if (rrn && ids.has("customerRef")) out.customerRef = { value: rrn.value, confirmed: false, source: { ...descSource(rrn.excerpt), confidence: "medium" as const } };
  const device = { kind: "device" as const, label: "Saved on this phone", confidence: "high" as const };
  const set = (id: string, value: string | undefined, source?: FieldValue["source"], staffId?: string) => {
    if (value && ids.has(id) && !out[id]?.value) out[id] = { value, confirmed: true, ...(source ? { source } : {}), ...(staffId ? { staffId } : {}) };
  };
  // The electrician last picked on this phone is the default for the lead and sign-off blocks.
  for (const [name, licence, saa] of [
    ["techName", "techLicence", "techSaa"],
    ["signName", "signLicence", "signSaa"],
    ["ewName", "ewLicence", "ewSaa"],
  ]) {
    set(name, profile.name, device, profile.id);
    set(licence, profile.licence, device, profile.id);
    set(saa, profile.saa, device, profile.id);
  }
  set("workDate", auDate(now));
  set("timeOnSite", `${p2(now.getHours())}:${p2(now.getMinutes())}`);
  set("signedAt", localStamp(now));
  return out;
}

export type DoneForm = { group: string; name: string; filename: string; timestamp?: string; uuid: string };

/** PDFs on the job that the app's forms saved, newest first, matched by filename pattern. */
export function formsDone(attachments: { uuid: string; name: string; timestamp?: string }[]): DoneForm[] {
  const out: DoneForm[] = [];
  for (const att of attachments) {
    const form = FORMS.find((f) => f.matches.test(att.name));
    if (!form) continue;
    out.push({ group: form.group, name: form.groupName, filename: att.name, timestamp: att.timestamp, uuid: att.uuid });
  }
  return out;
}

/** The form to pick by default for this job. */
export function suggestedGroup(job: FormJob): string {
  return FORMS.find((f) => f.suggest?.(job))?.group || "solar-testing";
}

export function groups(): { group: string; name: string; short: string; forms: FormDefinition[] }[] {
  const out: { group: string; name: string; short: string; forms: FormDefinition[] }[] = [];
  for (const form of FORMS) {
    let entry = out.find((g) => g.group === form.group);
    if (!entry) {
      entry = { group: form.group, name: form.groupName, short: form.groupShort, forms: [] };
      out.push(entry);
    }
    entry.forms.push(form);
  }
  return out;
}

/** IndexedDB key for a draft. The commissioning sheet keeps its original key. */
export function draftKeyFor(jobId: string, templateId?: string): string {
  const form = templateId ? getForm(templateId) : undefined;
  if (!templateId || !form || form.template.kind !== "form") return `draft:${jobId}`;
  return `draft:${jobId}:${templateId}`;
}

export function pendingKeyFor(jobId: string, templateId?: string): string {
  return draftKeyFor(jobId, templateId).replace(/^draft:/, "pending:");
}

/** Diary note for a form PDF. */
export function formNote(input: {
  templateId: string;
  jobNumber: string;
  address: string;
  values: Record<string, FieldValue>;
  filename: string;
}): string {
  const form = getForm(input.templateId);
  const v = (id: string) => (input.values[id]?.value || "").trim();
  const lines = [`${form?.noteTitle || "Form"} saved: ${input.filename}`, `Job ${input.jobNumber} — ${input.address.replace(/\s*\n\s*/g, ", ")}`];
  if (v("proceed")) lines.push(`Safe to proceed: ${v("proceed")}${v("proceed") === "No" && input.values.proceed?.note ? ` (${input.values.proceed.note})` : ""}`);
  const present = flattenFields(input.templateId, input.values)
    .filter((flat) => flat.id.endsWith(".present") && v(flat.id) === "Yes")
    .map((flat) => {
      const key = flat.id.replace(/\.present$/, "");
      return `${flat.field.label} (${v(`${key}.before`) || "?"} → ${v(`${key}.after`) || "?"})`;
    });
  if (present.length) lines.push(`Hazards: ${present.join("; ")}`);
  if (v("signName")) lines.push(`Signed: ${staffLine({ name: v("signName"), licence: v("signLicence"), saa: v("signSaa") })}`);
  if (v("overallResult")) lines.push(`Overall result: ${v("overallResult").toUpperCase()}`);
  if (v("recommendations")) lines.push(`Recommendations: ${v("recommendations").slice(0, 300)}`);
  return lines.join("\n");
}
