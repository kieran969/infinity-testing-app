import { serviceMode } from "@/lib/mode";
import { createJobNote, sm8, uploadAttachment } from "@/lib/servicem8/client";
import { site } from "./store";
import type { WritebackMode, WritebackResult } from "./types";

/**
 * The ONE place variations, layout approvals and stuck threads write to ServiceM8 (note, attachments, line items).
 * - mock mode (no ServiceM8 credential, tests/local): the existing mock writers record what would be sent.
 * - live credential + Office setting "live write-back" OFF (the default): dry run, nothing is sent, the plan is logged.
 * - live + setting ON: real writes to the listed job numbers ("*" = every job). Writes only ever happen when a tech or the office acts on a job.
 */
export type WritebackInput = {
  jobUuid: string;
  jobNumber: string;
  note: string;
  attachments?: { name: string; contentType: string; bytes: Uint8Array }[];
  lineItems?: { name: string; qty: number; price: number | null }[];
};

export async function writebackMode(jobNumber: string): Promise<WritebackMode> {
  if (serviceMode() === "mock") return "mock";
  const s = await site("getSettings");
  if (!s.liveWriteback) return "dry-run";
  // Live writes reach the listed job numbers; "*" in the list means every job. No list = nothing goes live.
  if (!s.liveJobs.includes("*") && !s.liveJobs.includes(jobNumber.replace(/^#/, ""))) return "dry-run";
  return "live";
}

function rid(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return `wb-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export async function writeBack(input: WritebackInput, now = new Date()): Promise<WritebackResult> {
  const settings = await site("getSettings");
  const mode = await writebackMode(input.jobNumber);
  const lineItems = settings.lineItems ? (input.lineItems || []).filter((l) => l.qty > 0) : [];
  const plan = {
    jobNumber: input.jobNumber,
    note: input.note,
    attachments: (input.attachments || []).map((a) => ({ name: a.name, contentType: a.contentType, bytes: a.bytes.length })),
    lineItems,
  };
  const base = { id: rid(), mode, at: now.toISOString(), plan };
  if (mode === "dry-run") return { ...base, ok: true, refs: [] };
  const refs: string[] = [];
  try {
    for (const a of input.attachments || []) refs.push(`attachment:${(await uploadAttachment(input.jobUuid, a.name, a.bytes, a.contentType)).uuid}`);
    for (const l of lineItems) {
      if (mode === "mock") {
        refs.push(`line:mock:${l.name}`);
        continue;
      }
      const res = await sm8("jobmaterial.json", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_uuid: input.jobUuid, name: l.name.slice(0, 200), quantity: String(l.qty), price: l.price == null ? "0" : String(l.price), active: 1 }),
      });
      if (!res.ok) throw new Error(`ServiceM8 line item failed (${res.status}).`);
      refs.push(`line:${res.headers.get("x-record-uuid") || "posted"}`);
    }
    refs.push(`note:${await createJobNote(input.jobUuid, input.note)}`);
    return { ...base, ok: true, refs };
  } catch (error) {
    return { ...base, ok: false, refs, error: (error as Error).message.slice(0, 200) };
  }
}
