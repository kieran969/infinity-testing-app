import { SM8_WARRANTY } from "@/config/warranty/brands";
import { serviceMode } from "@/lib/mode";
import { putSheetObject } from "@/lib/storage";
import { parseBadges, sm8 } from "./client";
import { MOCK_JOBS } from "./mock-data";

/**
 * The only job-record writes the warranty flow makes (approved by the owner, 5 Dec 2026), on the claim's own job:
 * - add the Warranty badge, and set the category to Warranty unless it is Inverter Swap or Battery (on submit)
 * - put the RMA number in purchase_order_number (status post with an RMA)
 * - remove the Warranty badge (status "closed")
 * Nothing else on the job is changed. The "WARRANTY - NO CHARGE" description prefix in the spec is NOT written.
 * Mock mode records the planned change instead of calling ServiceM8.
 */

export type JobChange = { tag?: boolean; rma?: string; removeBadge?: boolean };
export type JobChangeResult = {
  mode: "mock" | "live";
  changed: Record<string, string>;
  skipped: string[];
  error?: string;
};

async function readJob(uuid: string): Promise<Record<string, unknown> | null> {
  if (serviceMode() === "mock") {
    const job = MOCK_JOBS.find((j) => j.uuid === uuid);
    return job ? { uuid, badges: JSON.stringify(job.badges || []), category_uuid: job.categoryUuid || "", purchase_order_number: job.purchaseOrder || "" } : null;
  }
  const res = await sm8(`job/${encodeURIComponent(uuid)}.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`ServiceM8 job read failed (${res.status}).`);
  return (await res.json()) as Record<string, unknown>;
}

/** RMA into the PO field without losing what's there: empty or our earlier "RMA …" is replaced, anything else is kept in front. */
export function poWithRma(current: string, rma: string): string {
  const cur = current.trim();
  const tag = `RMA ${rma.trim()}`;
  if (!cur || /^RMA\s/i.test(cur)) return tag.slice(0, 100);
  if (cur.includes(rma.trim())) return cur;
  return `${cur.replace(/\s*\|\s*RMA\s.*$/i, "")} | ${tag}`.slice(0, 100);
}

export function plannedChanges(raw: Record<string, unknown>, change: JobChange): { body: Record<string, string>; skipped: string[] } {
  const body: Record<string, string> = {};
  const skipped: string[] = [];
  const badges = parseBadges(raw.badges) || [];
  if (change.tag) {
    if (!badges.includes(SM8_WARRANTY.badgeUuid)) body.badges = JSON.stringify([...badges, SM8_WARRANTY.badgeUuid]);
    else skipped.push("badge already on the job");
    const category = String(raw.category_uuid || "");
    if (category === SM8_WARRANTY.categoryWarranty) skipped.push("category already Warranty");
    else if ((SM8_WARRANTY.keepCategories as readonly string[]).includes(category)) skipped.push("category kept (Inverter Swap / Battery)");
    else body.category_uuid = SM8_WARRANTY.categoryWarranty;
  }
  if (change.removeBadge) {
    if (badges.includes(SM8_WARRANTY.badgeUuid)) body.badges = JSON.stringify(badges.filter((b) => b !== SM8_WARRANTY.badgeUuid));
    else skipped.push("badge not on the job");
  }
  if (change.rma?.trim()) {
    const next = poWithRma(String(raw.purchase_order_number || ""), change.rma);
    if (next !== String(raw.purchase_order_number || "").trim()) body.purchase_order_number = next;
    else skipped.push("PO already holds the RMA");
  }
  return { body, skipped };
}

export async function updateWarrantyJob(jobUuid: string, change: JobChange): Promise<JobChangeResult> {
  const mode = serviceMode() === "mock" ? "mock" : "live";
  try {
    const raw = await readJob(jobUuid);
    if (!raw) return { mode, changed: {}, skipped: [], error: "Job not found in ServiceM8." };
    const { body, skipped } = plannedChanges(raw, change);
    if (!Object.keys(body).length) return { mode, changed: {}, skipped };
    if (mode === "mock") {
      await putSheetObject(
        `job-update-${jobUuid}-${Date.now()}.json`,
        new TextEncoder().encode(JSON.stringify({ jobUuid, body }, null, 2)),
        "application/json",
      );
      return { mode, changed: body, skipped };
    }
    const res = await sm8(`job/${encodeURIComponent(jobUuid)}.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { mode, changed: {}, skipped, error: `ServiceM8 job update failed (${res.status}).` };
    return { mode, changed: body, skipped };
  } catch (error) {
    return { mode, changed: {}, skipped: [], error: (error as Error).message.slice(0, 160) };
  }
}
