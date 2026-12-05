import { getForm } from "@/lib/sheets/load";
import { isoDay } from "@/config/forms/util";
import { renderWarrantyClaim, type ClaimPdfPhoto } from "@/lib/pdf/warranty";
import { appOrigin, notifyAdmins } from "@/lib/push/notify";
import { createJobNote, uploadAttachment } from "@/lib/servicem8/client";
import { plannedChanges, updateWarrantyJob, type JobChangeResult } from "@/lib/servicem8/warranty-job";
import { setBrandOverrides, type BrandJson } from "@/config/warranty/brands";
import { claimWebhook } from "./webhook";
import { serviceMode } from "@/lib/mode";
import type { FieldValue } from "@/lib/sheets/types";
import { buildClaim, claimIdFor, claimJsonName, PHOTO_SLOTS, STATE_LABELS, statusNote, submitNote, type ClaimPhoto } from "./claim";
import type { ClaimRecord } from "./core";
import { wc } from "./store";

export type PlatePhoto = { label: string; caption?: string; dataUrl?: string; attachmentId?: string };
type Job = { uuid: string; jobNumber: string; address: string; companyName: string };

const DATA_URL = /^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/;
const MAX_PHOTOS = 24;

/** Loads the office's brand table override (if any) before validating or building a claim on the server. */
export async function loadBrandTable(): Promise<void> {
  try {
    const { rows } = await wc("brands");
    setBrandOverrides(rows as BrandJson[]);
  } catch {
    /* built-in table */
  }
}

const filesBase = (claimId: string) => `${appOrigin().replace(/\/$/, "")}/api/warranty/claims/${claimId}/files`;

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
export async function submitWarrantyClaim(
  job: Job,
  values: Record<string, FieldValue>,
  plates: PlatePhoto[],
  actor: string,
  when = new Date(),
  opts: { test?: boolean } = {},
): Promise<SubmitResult> {
  await loadBrandTable();
  const claimId = opts.test ? crypto.randomUUID() : await claimIdFor(job.uuid, values);
  const existing = await wc("get", claimId);
  const form = getForm("warranty-claim")!;
  const pdfName = form.filename({ jobNumber: job.jobNumber, values, when });
  if (existing) return { duplicate: true, record: existing, filename: existing.claim.files?.pdf || pdfName, job: null, mode: serviceMode() };
  const jsonName = claimJsonName(job.jobNumber);
  const photos = collectPhotos(values, plates);
  const today = isoDay(when);
  const base = filesBase(claimId);
  for (const p of photos.listed) p.url = p.photoId ? `${base}/photo-${p.photoId}` : p.attachmentUuid ? `${base}/att-${p.attachmentUuid}` : null;
  const claim = buildClaim({
    claimId,
    isTest: !!opts.test,
    job,
    values,
    photos: photos.listed,
    files: { pdf: pdfName, json: jsonName, pdfUrl: `${base}/pdf`, jsonUrl: `${base}/json` },
    now: when,
    today,
  });
  const pdf = await renderWarrantyClaim(claim, photos.pdf, values.signature?.value, when);
  let sm8: Record<string, unknown>;
  let noteUuid: string | undefined;
  let pdfUuid: string | undefined;
  let jobChange: JobChangeResult | null = null;
  if (opts.test) {
    // TEST claim: nothing goes to ServiceM8. Record what would have been written.
    sm8 = {
      mode: "test",
      wouldWrite: {
        attachments: [pdfName, jsonName],
        note: submitNote(claim),
        job: plannedChanges({ badges: "[]", category_uuid: "", purchase_order_number: "" }, { tag: true }).body,
      },
    };
  } else {
    const pdfAtt = await uploadAttachment(job.uuid, pdfName, pdf, "application/pdf");
    claim.files.pdfAttachmentUuid = pdfUuid = pdfAtt.uuid;
    const jsonAtt = await uploadAttachment(job.uuid, jsonName, new TextEncoder().encode(JSON.stringify(claim, null, 2)), "application/json");
    claim.files.jsonAttachmentUuid = jsonAtt.uuid;
    noteUuid = await createJobNote(job.uuid, submitNote(claim));
    jobChange = await updateWarrantyJob(job.uuid, { tag: true });
    sm8 = { mode: serviceMode(), noteUuid, pdf: pdfAtt.uuid, json: jsonAtt.uuid, job: jobChange };
  }
  const webhook = await claimWebhook({ claim_id: claimId, job_number: job.jobNumber, brand: claim.equipment.brand });
  if (webhook.sent) sm8.webhook = webhook;
  const { record } = await wc("create", claim, photos.stored, actor, sm8);
  await notifyAdmins(
    {
      title: opts.test ? "TEST warranty claim" : "New warranty claim",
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
    attachmentUuid: pdfUuid,
    noteUuid,
    job: jobChange,
    mode: opts.test ? "test" : serviceMode(),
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
  const sm8: Record<string, unknown> = { mode: current.isTest ? "test" : serviceMode() };
  const note = statusNote(current.claim, input, actor);
  const change = input.rma || input.state === "closed" ? { rma: input.rma, removeBadge: input.state === "closed" } : null;
  if (current.isTest) {
    sm8.wouldWrite = { note, ...(change ? { job: change } : {}) };
  } else {
    try {
      sm8.noteUuid = await createJobNote(current.jobUuid, note);
    } catch (error) {
      sm8.noteError = (error as Error).message.slice(0, 160);
    }
    if (change) sm8.job = await updateWarrantyJob(current.jobUuid, change);
  }
  if (input.state === "delivered") {
    const pushed = await notifyAdmins(
      {
        title: `${current.isTest ? "TEST: " : ""}Warranty replacement delivered`,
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
    nextAction: record.nextAction,
    isTest: record.isTest,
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
      pdf: `${base}/files/pdf`,
      json: `${base}/files/json`,
      office: `${origin.replace(/\/$/, "")}/admin/warranty/${record.id}`,
    },
  };
}
