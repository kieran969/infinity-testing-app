import { readEnv } from "@/lib/env";
import { apiBase, serviceMode } from "@/lib/mode";
import { getSheetObject, loadPublicFile, putSheetObject } from "@/lib/storage";
import { attachmentFile, MOCK_ATTACHMENTS, MOCK_JOBS, MOCK_NOTES } from "./mock-data";
import { searchJobs, stripJobPrefix, toIndexedJob, type IndexedJob } from "./search";
import type { AttachmentRecord, DownloadedFile, JobRecord, NoteRecord, SaveResult, UploadResult } from "./types";

type FetchInit = { method?: string; headers?: Record<string, string>; body?: BodyInit | null };

function authHeaders(): Record<string, string> {
  const token = readEnv("SERVICEM8_ACCESS_TOKEN");
  if (token) {
    return { Authorization: `Bearer ${token}`, Accept: "application/json" };
  }
  const key = readEnv("SERVICEM8_API_KEY");
  if (key) {
    return { "X-API-Key": key, Accept: "application/json" };
  }
  throw new Error("No ServiceM8 credential. Set SERVICEM8_API_KEY or SERVICEM8_ACCESS_TOKEN, or use mock mode.");
}

export async function sm8(pathAndQuery: string, init: FetchInit = {}): Promise<Response> {
  const headers = { ...authHeaders(), ...(init.headers || {}) };
  return fetch(`${apiBase()}/${pathAndQuery.replace(/^\//, "")}`, { ...init, headers });
}

function asText(value: unknown): string {
  return value == null ? "" : String(value);
}

export function mapJob(raw: Record<string, unknown>, companyName = ""): JobRecord {
  return {
    uuid: asText(raw.uuid),
    jobNumber: asText(raw.generated_job_id || raw.job_number || raw.uuid),
    status: asText(raw.status),
    address: asText(raw.job_address),
    description: asText(raw.job_description),
    companyName: companyName || asText(raw.company_name || raw.billing_contact),
    companyUuid: asText(raw.company_uuid) || undefined,
    purchaseOrder: asText(raw.purchase_order_number).trim() || undefined,
    badges: parseBadges(raw.badges),
    categoryUuid: asText(raw.category_uuid) || undefined,
    ...customFields(raw),
    ...(raw.active != null && raw.active !== "" ? { active: asText(raw.active) !== "0" } : {}),
  };
}

function customFields(raw: Record<string, unknown>): { customFields?: Record<string, string> } {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (/^customfield|nmi|meter/i.test(k) && v != null && String(v).trim() && typeof v !== "object") out[k] = String(v).slice(0, 120);
  return Object.keys(out).length ? { customFields: out } : {};
}

/** job.json `badges` is a JSON array string of badge uuids ("" or "[]" when none). */
export function parseBadges(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) return raw.map(String);
  const t = asText(raw).trim();
  if (!t) return undefined;
  try {
    const list = JSON.parse(t);
    return Array.isArray(list) ? list.map(String) : undefined;
  } catch {
    return undefined;
  }
}

const INDEX_TTL_MS = 5 * 60 * 1000;
const PAGE_SIZE = 5000;
let jobIndex: { at: number; jobs: IndexedJob[] } | null = null;
let indexBuild: Promise<IndexedJob[]> | null = null;

/** Every row of a ServiceM8 list endpoint, following x-next-cursor pages. */
async function fetchAll(endpoint: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor = "-1";
  for (let page = 0; page < 50; page++) {
    const res = await sm8(`${endpoint}?cursor=${encodeURIComponent(cursor)}&limit=${PAGE_SIZE}`);
    if (res.status === 429) throw Object.assign(new Error("ServiceM8 is busy (too many requests). Try again in a minute."), { status: 503 });
    if (!res.ok) throw Object.assign(new Error(`ServiceM8 ${endpoint} failed (${res.status}).`), { status: 502 });
    const batch = (await res.json()) as Record<string, unknown>[];
    if (Array.isArray(batch)) rows.push(...batch);
    const next = res.headers.get("x-next-cursor");
    if (!next || !Array.isArray(batch) || batch.length === 0) break;
    cursor = next;
  }
  return rows;
}

/** All jobs (every status, every age, inactive too) with client names. Two ServiceM8 calls, cached 5 minutes. */
async function loadJobIndex(): Promise<IndexedJob[]> {
  if (jobIndex && Date.now() - jobIndex.at < INDEX_TTL_MS) return jobIndex.jobs;
  if (!indexBuild) {
    indexBuild = (async () => {
      const [jobRows, companyRows] = await Promise.all([
        fetchAll("job.json"),
        fetchAll("company.json").catch(() => [] as Record<string, unknown>[]),
      ]);
      const names = new Map<string, string>();
      for (const c of companyRows) names.set(asText(c.uuid), asText(c.name));
      const jobs = jobRows.map((row) => toIndexedJob(row, names.get(asText(row.company_uuid)) || ""));
      jobIndex = { at: Date.now(), jobs };
      return jobs;
    })().finally(() => {
      indexBuild = null;
    });
  }
  return indexBuild;
}

/** Exact job number / PO lookups straight against ServiceM8, used when the full index cannot be built. */
async function exactLookup(query: string): Promise<IndexedJob[]> {
  const value = stripJobPrefix(query).replace(/'/g, "");
  if (!value) return [];
  const found: IndexedJob[] = [];
  for (const field of ["generated_job_id", "purchase_order_number"]) {
    const res = await sm8(`job.json?$filter=${encodeURIComponent(`${field} eq '${value}'`)}`);
    if (!res.ok) continue;
    const rows = (await res.json()) as Record<string, unknown>[];
    if (Array.isArray(rows)) found.push(...rows.map((row) => toIndexedJob(row)));
  }
  return found;
}

export type JobSearch = { jobs: JobRecord[]; total: number; warning?: string };

export async function searchAllJobs(query: string): Promise<JobSearch> {
  if (serviceMode() === "mock") {
    const index = MOCK_JOBS.map((job) => ({ purchaseOrder: "", active: true, date: "", ...job }) as IndexedJob);
    return searchJobs(index, query);
  }
  try {
    return searchJobs(await loadJobIndex(), query);
  } catch (error) {
    if (!query.trim()) throw error;
    const exact = await exactLookup(query).catch(() => [] as IndexedJob[]);
    if (exact.length) {
      return {
        ...searchJobs(exact, query),
        warning: "Only exact job and work order numbers could be checked just now. Try again in a minute for a full search.",
      };
    }
    throw error;
  }
}

export async function listJobs(query: string): Promise<JobRecord[]> {
  return (await searchAllJobs(query)).jobs;
}

/** Test hook: forget the cached index. */
export function resetJobIndex(): void {
  jobIndex = null;
  indexBuild = null;
}

export async function getJob(uuid: string): Promise<JobRecord | null> {
  if (serviceMode() === "mock") return MOCK_JOBS.find((j) => j.uuid === uuid) || null;
  const res = await sm8(`job/${uuid}.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`ServiceM8 job failed (${res.status}).`);
  const raw = (await res.json()) as Record<string, unknown>;
  let companyName = "";
  if (raw.company_uuid) {
    const companyRes = await sm8(`company/${asText(raw.company_uuid)}.json`);
    if (companyRes.ok) {
      const company = (await companyRes.json()) as Record<string, unknown>;
      companyName = asText(company.name);
    }
  }
  return mapJob(raw, companyName);
}

export async function listNotes(jobUuid: string): Promise<NoteRecord[]> {
  if (serviceMode() === "mock") return MOCK_NOTES[jobUuid] || [];
  const filter = encodeURIComponent(`related_object eq 'job' and related_object_uuid eq '${jobUuid}' and active eq 1`);
  const res = await sm8(`note.json?$filter=${filter}`);
  if (!res.ok) throw new Error(`ServiceM8 notes failed (${res.status}).`);
  const rows = (await res.json()) as Record<string, unknown>[];
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    uuid: asText(row.uuid),
    note: asText(row.note),
    createDate: asText(row.create_date) || undefined,
  }));
}

const IMAGE_TYPES = /^\.?(jpe?g|png|webp|gif|heic|heif|avif)$/i;

export function attachmentKind(fileType: string, name = ""): "image" | "pdf" | "other" {
  const t = fileType.toLowerCase();
  if (IMAGE_TYPES.test(t) || /\.(jpe?g|png|webp|heic|avif)$/i.test(name)) return "image";
  if (/^\.?pdf$/.test(t) || /\.pdf$/i.test(name)) return "pdf";
  return "other";
}

export async function listAttachments(jobUuid: string): Promise<AttachmentRecord[]> {
  if (serviceMode() === "mock") {
    return (MOCK_ATTACHMENTS[jobUuid] || []).map((a) => ({ ...a, kind: a.kind || attachmentKind(a.fileType, a.name) }));
  }
  const filter = encodeURIComponent(`related_object eq 'job' and related_object_uuid eq '${jobUuid}' and active eq 1`);
  const res = await sm8(`attachment.json?$filter=${filter}`);
  if (!res.ok) throw new Error(`ServiceM8 attachments failed (${res.status}).`);
  const rows = (await res.json()) as Record<string, unknown>[];
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const fileType = asText(row.file_type);
      const name = asText(row.attachment_name || row.file_name || "attachment");
      return {
        uuid: asText(row.uuid),
        name,
        fileType,
        contentType: asText(row.content_type || "application/octet-stream"),
        timestamp: asText(row.timestamp) || undefined,
        kind: attachmentKind(fileType, name),
      };
    })
    .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
}

export async function downloadAttachment(uuid: string): Promise<DownloadedFile> {
  if (serviceMode() === "mock") {
    if (uuid.startsWith("mock-")) {
      const saved = await getSheetObject(uuid.slice(5));
      if (saved) return { bytes: saved.bytes, contentType: saved.contentType, name: uuid.slice(5) };
    }
    const name = attachmentFile(uuid);
    if (!name) throw new Error("Sample attachment not found.");
    const bytes = await loadPublicFile(`/samples/${name}`);
    return { bytes, contentType: "image/png", name };
  }
  const metaRes = await sm8(`attachment/${uuid}.file`, { method: "GET" });
  if (metaRes.status >= 300 && metaRes.status < 400) {
    const location = metaRes.headers.get("location");
    if (!location) throw new Error("Attachment redirect had no Location header.");
    const fileRes = await fetch(location);
    if (!fileRes.ok) throw new Error(`Attachment file failed (${fileRes.status}).`);
    const bytes = new Uint8Array(await fileRes.arrayBuffer());
    return {
      bytes,
      contentType: fileRes.headers.get("content-type") || "application/octet-stream",
      name: uuid,
    };
  }
  if (!metaRes.ok) throw new Error(`Attachment download failed (${metaRes.status}).`);
  const bytes = new Uint8Array(await metaRes.arrayBuffer());
  return { bytes, contentType: metaRes.headers.get("content-type") || "application/octet-stream", name: uuid };
}

export async function uploadAttachment(jobUuid: string, filename: string, bytes: Uint8Array, contentType: string): Promise<UploadResult> {
  if (serviceMode() === "mock") {
    const record = { uuid: `mock-${filename}`, filename, jobUuid, contentType, at: new Date().toISOString() };
    await putSheetObject(filename, bytes, contentType);
    await putSheetObject(
      `${filename}.json`,
      new TextEncoder().encode(JSON.stringify(record, null, 2)),
      "application/json",
    );
    return { uuid: record.uuid, filename };
  }
  const form = new FormData();
  form.set("related_object", "job");
  form.set("related_object_uuid", jobUuid);
  form.set("attachment_name", filename);
  form.set("file", new Blob([Buffer.from(bytes)], { type: contentType }), filename);
  const res = await sm8("attachment.json", { method: "POST", body: form });
  if (res.status !== 200 && res.status !== 201) {
    const detail = await res.text();
    throw new Error(`ServiceM8 attachment upload failed (${res.status}). ${detail.slice(0, 180)}`);
  }
  const uuid = res.headers.get("x-record-uuid") || "";
  let bodyUuid = uuid;
  try {
    const body = (await res.json()) as { uuid?: string };
    if (body.uuid) bodyUuid = body.uuid;
  } catch {
    bodyUuid = uuid;
  }
  return { uuid: bodyUuid || uuid, filename };
}

export async function createJobNote(jobUuid: string, note: string): Promise<string> {
  if (serviceMode() === "mock") {
    const id = `note-${Date.now()}`;
    await putSheetObject(
      `${id}.json`,
      new TextEncoder().encode(JSON.stringify({ uuid: id, related_object: "job", related_object_uuid: jobUuid, note }, null, 2)),
      "application/json",
    );
    return id;
  }
  const res = await sm8("note.json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      note,
      related_object: "job",
      related_object_uuid: jobUuid,
      active: 1,
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`ServiceM8 note failed (${res.status}). ${detail.slice(0, 180)}`);
  }
  return res.headers.get("x-record-uuid") || "posted";
}

export async function saveSheetToJob(jobUuid: string, filename: string, pdf: Uint8Array, note: string): Promise<SaveResult> {
  const attachment = await uploadAttachment(jobUuid, filename, pdf, "application/pdf");
  const noteUuid = await createJobNote(jobUuid, note);
  return { attachment, noteUuid, mode: serviceMode() };
}

export type JobContact = { name: string; phone: string; email: string; type: string };

/** The job's site contact (JOB type first, then billing), read-only. Used to prefill the NOC owner/occupier. */
export async function getJobContact(jobUuid: string): Promise<JobContact | null> {
  if (serviceMode() === "mock") {
    return jobUuid === "job-10482" ? { name: "Sam Sample", phone: "0400 000 000", email: "sam.sample@example.com", type: "JOB" } : null;
  }
  const res = await sm8(`jobcontact.json?%24filter=${encodeURIComponent(`job_uuid eq '${jobUuid}'`)}`);
  if (!res.ok) return null;
  const rows = ((await res.json()) as Record<string, unknown>[]).filter((r) => String(r.active ?? "1") === "1");
  const rank = (t: string) => (/^job$/i.test(t) ? 0 : /billing/i.test(t) ? 1 : 2);
  rows.sort((a, b) => rank(asText(a.type)) - rank(asText(b.type)));
  const row = rows[0];
  if (!row) return null;
  return {
    name: [asText(row.first), asText(row.last)].filter(Boolean).join(" ").trim(),
    phone: asText(row.mobile) || asText(row.phone),
    email: asText(row.email),
    type: asText(row.type),
  };
}

/** Staff uuids with Staff Leave in ServiceM8 on a Perth day (read-only, availability.json). Mock: none. */
export async function staffLeaveOn(day: string): Promise<string[]> {
  if (serviceMode() === "mock") return [];
  const res = await sm8(`availability.json?%24filter=${encodeURIComponent(`active eq '1'`)}`);
  if (!res.ok) return [];
  const rows = (await res.json()) as Record<string, unknown>[];
  return rows
    .filter((r) => asText(r.regarding_object) === "staff" && /^staff-/.test(asText(r.availability_type)))
    .filter((r) => asText(r.start_timestamp).slice(0, 10) <= day && asText(r.end_timestamp).slice(0, 10) >= day)
    .map((r) => asText(r.regarding_object_uuid));
}
