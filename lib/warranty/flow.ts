import { getForm } from "@/lib/sheets/load";
import { isoDay } from "@/config/forms/util";
import { renderWarrantyClaim, type ClaimPdfPhoto } from "@/lib/pdf/warranty";
import { appOrigin, notifyAdmins } from "@/lib/push/notify";
import { createJobNote, uploadAttachment } from "@/lib/servicem8/client";
import { updateWarrantyJob, type JobChangeResult } from "@/lib/servicem8/warranty-job";
import { serviceMode } from "@/lib/mode";
import type { FieldValue } from "@/lib/sheets/types";
import { buildClaim, claimIdFor, claimJsonName, PHOTO_SLOTS, STATE_LABELS, statusNote, submitNote, type ClaimPhoto } from "./claim";
import type { ClaimRecord } from "./core";
import { wc } from "./store";

export type PlatePhoto = { label: string; caption?: string; dataUrl?: string; attachmentId?: string };
type Job = { uuid: string; jobNumber: string; address: string; companyName: string };

const DATA_URL = /^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/;
const MAX_PHOTOS = 24;

function collectPhotos(values: Record<string, FieldValue>, plates: PlatePhoto[]) {
  const stored: { id: string; slot: string; caption: string; mime: string; b64: string }[] = [];
  const listed: ClaimPhoto[] = [];
  const pdf: ClaimPdfPhoto[] = [];
  let n = 0;
  const add = (slot: string, label: string, caption: string, dataUrl?: string, attachmentId?: string) => {
    if (n >= MAX_PHOTOS) return;
    const m = dataUrl?.match(DATA_URL);
    if (m) {
      n += 1;
      const id = `p${n}`;
      stored.push({ id, slot, caption, mime: m[1], b64: m[2] });
      listed.push({ slot, caption: caption || label, photoId: id, attachmentUuid: null });
      pdf.push({ label, caption, dataUrl });
    } else if (attachmentId) {
      n += 1;
      listed.push({ slot, caption: caption || label, attachmentUuid: attachmentId });
    }
  };
  if (!values["photo.plate"]?.photoDataUrl) for (const p of plates.slice(0, 4)) add("photo.plate", p.label || "Data plate", p.caption || "", p.dataUrl, p.attachmentId);
  for (const [slot, label] of PHOTO_SLOTS) {
    const v = values[slot];
    if (v?.photoDataUrl) add(slot, label, (v.value || "").trim(), v.photoDataUrl);
    if (slot === "photo.plate" && v?.photoDataUrl) for (const p of plates.slice(0, 2)) add("photo.plate", p.label || "Data plate", p.caption || "", p.dataUrl, p.attachmentId);
  }
  return { stored, listed, pdf };
}

export type SubmitResult = {
  duplicate: boolean;
  record: ClaimRecord;
  pdfBase64?: string;
  filename: string;
  attachmentUuid?: string;
  noteUuid?: string;
  job: JobChangeResult | null;
  mode: string;
};

/**
 * Tech saved the Warranty Claim: claim PDF + JSON to the job, one diary note, Warranty badge + category,
 * the claim record (state submitted) and a push to the office. A re-send of the same claim changes nothing.
 */
export async function submitWarrantyClaim(job: Job, values: Record<string, FieldValue>, plates: PlatePhoto[], actor: string, when = new Date()): Promise<SubmitResult> {
  const claimId = await claimIdFor(job.uuid, values);
  const existing = await wc("get", claimId);
  const form = getForm("warranty-claim")!;
  const pdfName = form.filename({ jobNumber: job.jobNumber, values, when });
  if (existing) return { duplicate: true, record: existing, filename: existing.claim.files?.pdf || pdfName, job: null, mode: serviceMode() };
  const jsonName = claimJsonName(job.jobNumber);
  const photos = collectPhotos(values, plates);
  const today = isoDay(when);
  const claim = buildClaim({ claimId, job, values, photos: photos.listed, files: { pdf: pdfName, json: jsonName }, now: when, today });
  const pdf = await renderWarrantyClaim(claim, photos.pdf, values.signature?.value, when);
  const pdfAtt = await uploadAttachment(job.uuid, pdfName, pdf, "application/pdf");
  claim.files.pdfAttachmentUuid = pdfAtt.uuid;
  const jsonAtt = await uploadAttachment(job.uuid, jsonName, new TextEncoder().encode(JSON.stringify(claim, null, 2)), "application/json");
  claim.files.jsonAttachmentUuid = jsonAtt.uuid;
  const noteUuid = await createJobNote(job.uuid, submitNote(claim));
  const jobChange = await updateWarrantyJob(job.uuid, { tag: true });
  const sm8 = { mode: serviceMode(), noteUuid, pdf: pdfAtt.uuid, json: jsonAtt.uuid, job: jobChange };
  const { record } = await wc("create", claim, photos.stored, actor, sm8);
  await notifyAdmins(
    {
      title: "New warranty claim",
      body: `Job ${job.jobNumber}: ${claim.equipment.brand} ${claim.equipment.model} (${claim.eligibilityDetail.summary})`.slice(0, 160),
      url: `/admin/warranty/${claimId}`,
      tag: `warranty-${claimId}`,
    },
    "warranty-new",
  ).catch(() => []);
  return {
    duplicate: false,
    record,
    pdfBase64: Buffer.from(pdf).toString("base64"),
    filename: pdfName,
    attachmentUuid: pdfAtt.uuid,
    noteUuid,
    job: jobChange,
    mode: serviceMode(),
  };
}

/**
 * Status post from the Warranty bot (or the office): history entry, ServiceM8 diary note, RMA to the PO field,
 * badge off on closed, and a push to the office when the replacement is delivered to site.
 */
export async function postStatus(claimId: string, raw: Record<string, unknown>, actor: string) {
  const { input, eventId, duplicate } = await wc("checkStatus", claimId, raw);
  if (duplicate) {
    const record = await wc("get", claimId);
    return { duplicate: true, entry: duplicate, record: record! };
  }
  const current = (await wc("get", claimId))!;
  const sm8: Record<string, unknown> = { mode: serviceMode() };
  try {
    sm8.noteUuid = await createJobNote(current.jobUuid, statusNote(current.claim, input, actor));
  } catch (error) {
    sm8.noteError = (error as Error).message.slice(0, 160);
  }
  if (input.rma || input.state === "closed") {
    sm8.job = await updateWarrantyJob(current.jobUuid, { rma: input.rma, removeBadge: input.state === "closed" });
  }
  if (input.state === "delivered") {
    const pushed = await notifyAdmins(
      {
        title: "Warranty replacement delivered",
        body: `Job ${current.jobNumber}: ${current.brand} replacement delivered to site. Book the return install.`,
        url: `/admin/warranty/${claimId}`,
        tag: `warranty-${claimId}`,
      },
      "warranty-delivered",
    ).catch(() => []);
    sm8.officePushed = pushed.length;
  }
  const { entry, record } = await wc("addStatus", claimId, input, actor, eventId, sm8);
  return { duplicate: false, entry, record };
}

/** The bot's view of a claim: claim JSON v1 + status + history + links. */
export function claimView(record: ClaimRecord, origin = appOrigin()) {
  const base = `${origin.replace(/\/$/, "")}/api/warranty/claims/${record.id}`;
  return {
    id: record.id,
    status: record.status,
    statusLabel: STATE_LABELS[record.status] || record.status,
    jobUuid: record.jobUuid,
    jobNumber: record.jobNumber,
    rma: record.rma,
    tracking: record.tracking,
    eta: record.eta,
    invoiceRef: record.invoiceRef,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    claim: {
      ...record.claim,
      status: record.status,
      history: record.history,
      photos: (record.claim.photos || []).map((p) => ({
        ...p,
        url: p.photoId ? `${base}/files/photo-${p.photoId}` : p.attachmentUuid ? `${base}/files/att-${p.attachmentUuid}` : null,
      })),
    },
    links: {
      self: base,
      status: `${base}/status`,
      pdf: record.claim.files?.pdfAttachmentUuid ? `${base}/files/pdf` : null,
      json: record.claim.files?.jsonAttachmentUuid ? `${base}/files/json` : null,
      office: `${origin.replace(/\/$/, "")}/admin/warranty/${record.id}`,
    },
  };
}
