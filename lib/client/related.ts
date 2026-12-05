"use client";

import { FORMS } from "@/config/forms";
import { draftKeyFor } from "@/lib/forms/runtime";
import { getForm } from "@/lib/sheets/load";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";
import { kvGet, kvSet } from "./db";

export type CompletedSnapshot = { templateId: string; name: string; values: Record<string, FieldValue>; savedAt: string };

/** Test sheets and reports whose values feed other forms (e.g. NOC & ESC). */
export function isTestTemplate(templateId: string): boolean {
  const form = getForm(templateId);
  return !form || form.template.kind !== "form" || form.pdf === "report" || form.pdf === "certificate";
}

export const completedKey = (jobId: string) => `completed:${jobId}`;

/** Called after a test sheet or report saves to ServiceM8. */
export async function rememberCompleted(jobId: string, templateId: string, values: Record<string, FieldValue>): Promise<void> {
  if (!isTestTemplate(templateId)) return;
  const name = getForm(templateId)?.template.name || templateId;
  await kvSet(completedKey(jobId), { templateId, name, values, savedAt: new Date().toISOString() } satisfies CompletedSnapshot);
}

/** The latest completed test/report for the job on this phone, else the newest test/report draft. */
export async function relatedTestValues(jobId: string): Promise<{ label: string; values: Record<string, FieldValue> } | undefined> {
  const done = await kvGet<CompletedSnapshot>(completedKey(jobId));
  const keys = new Set<string>([draftKeyFor(jobId)]);
  for (const form of FORMS) if (isTestTemplate(form.template.id)) keys.add(draftKeyFor(jobId, form.template.id));
  let best: SheetDraft | undefined;
  for (const key of keys) {
    const draft = await kvGet<SheetDraft>(key);
    if (draft?.values && (!best || (draft.updatedAt || "") > (best.updatedAt || ""))) best = draft;
  }
  if (done && (!best || done.savedAt >= (best.updatedAt || ""))) {
    return { label: `From the saved ${done.name} on this phone`, values: done.values };
  }
  if (best) return { label: `From the ${getForm(best.templateId)?.template.name || "test sheet"} draft on this phone`, values: best.values };
  if (done) return { label: `From the saved ${done.name} on this phone`, values: done.values };
  return undefined;
}
