"use client";

import { useEffect, useState } from "react";
import { kvGet, kvSet } from "./db";
import { reconcileScan } from "@/lib/sheets/merge";
import type { PhotoClass, ScanField, Equipment } from "@/lib/vision/scan";

/**
 * Reads the data plate photos and equipment documents already on a ServiceM8 job.
 * The phone decodes and shrinks the photos (ServiceM8 stores many as AVIF/HEIC, which the AI and the Worker cannot read).
 * Results are cached on the phone per job and attachment set, so reopening a job is instant.
 */

export const MAX_SCAN_PHOTOS = 20;
const CONCURRENCY = 3;
const SCAN_VERSION = 2;

export type ScanAttachment = { uuid: string; name: string; fileType?: string; timestamp?: string; kind?: "image" | "pdf" | "other" };
export type JobScan = {
  status: "idle" | "reading" | "done" | "error";
  total: number;
  prepared: number;
  step: string;
  photoFields: ScanField[];
  docFields: ScanField[];
  classes: PhotoClass[];
  equipment: Equipment[];
  documents: string[];
  error?: string;
  signature?: string;
  version?: number;
};

const EMPTY: JobScan = { status: "idle", total: 0, prepared: 0, step: "", photoFields: [], docFields: [], classes: [], equipment: [], documents: [] };
const state = new Map<string, JobScan>();
const running = new Map<string, Promise<JobScan>>();
const listeners = new Map<string, Set<(s: JobScan) => void>>();

function emit(jobId: string, next: JobScan) {
  state.set(jobId, next);
  for (const fn of listeners.get(jobId) || []) fn(next);
}

export function scanFields(scan: JobScan): ScanField[] {
  return reconcileScan(scan.photoFields, scan.docFields).fields;
}

export function scanConflict(scan: JobScan): string {
  return reconcileScan(scan.photoFields, scan.docFields).conflict;
}

export function newestPhotos(attachments: ScanAttachment[], max = MAX_SCAN_PHOTOS): ScanAttachment[] {
  return attachments
    .filter((a) => (a.kind ? a.kind === "image" : /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(a.name) || /jpe?g|png|webp|heic|avif/i.test(a.fileType || "")))
    .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")))
    .slice(0, max);
}

type Decoded = { source: ImageBitmap | HTMLImageElement; w: number; h: number };

/** Decodes anything the browser can show (AVIF, HEIC on iPhone, JPEG, PNG). */
async function decode(blob: Blob): Promise<Decoded> {
  try {
    const bmp = await createImageBitmap(blob);
    return { source: bmp, w: bmp.width, h: bmp.height };
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("This photo format cannot be read on this phone."));
        el.src = url;
      });
      return { source: img, w: img.naturalWidth, h: img.naturalHeight };
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

function release(d: Decoded) {
  if ("close" in d.source) d.source.close();
}

/** Renders a region (fractions) to JPEG. Small regions are enlarged so the AI sees the label text at full detail. */
function render(d: Decoded, opts: { max: number; quality: number; box?: [number, number, number, number]; minShort?: number }): string {
  const [l, t, r, b] = opts.box || [0, 0, 1, 1];
  const sx = Math.round(l * d.w);
  const sy = Math.round(t * d.h);
  const sw = Math.max(1, Math.round((r - l) * d.w));
  const sh = Math.max(1, Math.round((b - t) * d.h));
  let scale = Math.min(1, opts.max / Math.max(sw, sh));
  if (opts.minShort && Math.min(sw, sh) * scale < opts.minShort) scale = Math.min(opts.max / Math.max(sw, sh), opts.minShort / Math.min(sw, sh), 2.5);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(d.source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", opts.quality);
}

/** Grows a label box so a slightly-off box still holds the whole plate (serial lines sit at the edges). */
export function padBox(box: [number, number, number, number]): [number, number, number, number] {
  const [l, t, r, b] = box;
  const pw = Math.max((r - l) * 0.25, 0.08);
  const ph = Math.max((b - t) * 0.25, 0.06);
  return [Math.max(0, l - pw), Math.max(0, t - ph), Math.min(1, r + pw), Math.min(1, b + ph)];
}

export async function blobToJpeg(blob: Blob, max = 1280, quality = 0.75): Promise<string> {
  const d = await decode(blob);
  try {
    return render(d, { max, quality });
  } finally {
    release(d);
  }
}

async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const index = i++;
        out[index] = await fn(items[index]);
      }
    }),
  );
  return out;
}

export function scanKey(jobId: string) {
  return `scan:${jobId}`;
}

export function getJobScan(jobId: string): JobScan {
  return state.get(jobId) || EMPTY;
}

/** Starts (or reuses) the scan for this job. Never blocks the UI; subscribe with useJobScan. */
export function startJobScan(jobId: string, attachments: ScanAttachment[], opts: { force?: boolean } = {}): Promise<JobScan> {
  const photos = newestPhotos(attachments);
  const pdfs = attachments.filter((a) => a.kind === "pdf" || /\.pdf$/i.test(a.name));
  const signature = `${SCAN_VERSION}|${photos.map((p) => p.uuid).join(",")}|${pdfs.map((p) => p.uuid).join(",")}`;
  const live = state.get(jobId);
  if (!opts.force && live?.signature === signature && (live.status === "done" || live.status === "reading")) {
    return running.get(jobId) || Promise.resolve(live);
  }
  const job = (async (): Promise<JobScan> => {
    if (!opts.force) {
      const cached = await kvGet<JobScan>(scanKey(jobId));
      if (cached && cached.signature === signature && cached.status === "done") {
        emit(jobId, cached);
        return cached;
      }
    }
    if (!photos.length && !pdfs.length) {
      const done = { ...EMPTY, status: "done" as const, signature, version: SCAN_VERSION };
      emit(jobId, done);
      await kvSet(scanKey(jobId), done);
      return done;
    }
    let cur: JobScan = { ...EMPTY, status: "reading", total: photos.length, step: photos.length ? `Reading ${photos.length} photos from ServiceM8…` : "Reading job documents from ServiceM8…", signature };
    emit(jobId, cur);
    const update = (patch: Partial<JobScan>) => {
      cur = { ...cur, ...patch };
      emit(jobId, cur);
    };
    const docsTask = pdfs.length
      ? fetch(`/api/jobs/${jobId}/scan/documents`, { method: "POST" })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d) update({ docFields: d.fields || [], equipment: d.equipment || [], documents: d.documents || [] });
          })
          .catch(() => undefined)
      : Promise.resolve();
    const post = async (body: unknown) => {
      const res = await fetch(`/api/jobs/${jobId}/scan/photos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Photo reading failed (${res.status}).`);
      return res.json();
    };
    const photoTask = (async () => {
      if (!photos.length) return;
      let prepared = 0;
      const blobs = new Map<string, Blob>();
      // 1. Download and shrink (the classify step only needs a small copy).
      const small = await pool(photos, CONCURRENCY, async (p) => {
        try {
          const res = await fetch(`/api/jobs/${jobId}/attachment/${p.uuid}`);
          if (!res.ok) return null;
          const blob = await res.blob();
          blobs.set(p.uuid, blob);
          return { attachmentId: p.uuid, dataUrl: await blobToJpeg(blob, 768, 0.72), name: p.name };
        } catch {
          return null;
        } finally {
          prepared += 1;
          update({ prepared, step: `Reading ${photos.length} photos from ServiceM8… ${prepared}/${photos.length}` });
        }
      });
      const usable = small.filter((x): x is { attachmentId: string; dataUrl: string; name: string } => !!x);
      if (!usable.length) return;
      // 2. Which are data plates.
      update({ step: `Looking for data plates in ${usable.length} photos…` });
      const { classes = [] } = (await post({ stage: "classify", photos: usable })) as { classes?: PhotoClass[] };
      update({ classes });
      const plates = classes.filter((c) => c.kind !== "other" && c.legible && blobs.has(c.attachmentId));
      if (!plates.length) return;
      // 3. Tight label boxes, then crop each plate from the full-size photo so small print stays readable.
      update({ step: `Reading ${plates.length} data plate${plates.length > 1 ? "s" : ""}…` });
      const decoded = new Map<string, Decoded>();
      for (const c of plates) decoded.set(c.attachmentId, await decode(blobs.get(c.attachmentId)!));
      let boxes: Record<string, [number, number, number, number]> = {};
      try {
        const mid = plates.map((c) => ({ attachmentId: c.attachmentId, dataUrl: render(decoded.get(c.attachmentId)!, { max: 1280, quality: 0.75 }) }));
        boxes = ((await post({ stage: "locate", photos: mid.slice(0, 6) })) as { boxes?: typeof boxes }).boxes || {};
      } catch {
        // fall back to the classify boxes
      }
      const byKind: Record<string, { attachmentId: string; dataUrl: string }[]> = { inverter: [], battery: [], panel: [] };
      for (const c of plates) {
        const d = decoded.get(c.attachmentId)!;
        const box = boxes[c.attachmentId] || c.box;
        const list = byKind[c.kind];
        if (list.length >= 3) continue;
        list.push({ attachmentId: c.attachmentId, dataUrl: render(d, { max: 2048, quality: 0.85, box: box ? padBox(box) : undefined, minShort: 768 }) });
      }
      for (const d of decoded.values()) release(d);
      const { fields = [] } = (await post({ stage: "extract", plates: byKind })) as { fields?: ScanField[] };
      update({ photoFields: fields });
    })();
    try {
      await Promise.all([photoTask, docsTask]);
      update({ status: "done", step: "", version: SCAN_VERSION });
      await kvSet(scanKey(jobId), cur);
    } catch (err) {
      update({ status: "error", step: "", error: err instanceof Error ? err.message : "Could not read the job photos." });
    } finally {
      running.delete(jobId);
    }
    return cur;
  })();
  running.set(jobId, job);
  return job;
}

export function useJobScan(jobId: string): JobScan {
  const [scan, setScan] = useState<JobScan>(() => getJobScan(jobId));
  useEffect(() => {
    const set = listeners.get(jobId) || new Set();
    set.add(setScan);
    listeners.set(jobId, set);
    setScan(getJobScan(jobId));
    if (getJobScan(jobId).status === "idle") {
      kvGet<JobScan>(scanKey(jobId)).then((cached) => {
        if (cached && getJobScan(jobId).status === "idle") emit(jobId, cached);
      });
    }
    return () => {
      set.delete(setScan);
    };
  }, [jobId]);
  return scan;
}

/** Plate photos found per slot, best first. */
export function platePhotos(scan: JobScan, slot: "inverter" | "battery" | "panel"): string[] {
  return scan.classes.filter((c) => c.kind === slot).sort((a, b) => Number(b.legible) - Number(a.legible)).map((c) => c.attachmentId);
}
