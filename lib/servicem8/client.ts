import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { apiBase, serviceMode } from "@/lib/mode";
import { attachmentFile, MOCK_ATTACHMENTS, MOCK_JOBS, MOCK_NOTES } from "./mock-data";
import type { AttachmentRecord, DownloadedFile, JobRecord, NoteRecord, SaveResult, UploadResult } from "./types";

type FetchInit = { method?: string; headers?: Record<string, string>; body?: BodyInit | null };

function authHeaders(): Record<string, string> {
  if (process.env.SERVICEM8_ACCESS_TOKEN) {
    return { Authorization: `Bearer ${process.env.SERVICEM8_ACCESS_TOKEN}`, Accept: "application/json" };
  }
  if (process.env.SERVICEM8_API_KEY) {
    return { "X-API-Key": process.env.SERVICEM8_API_KEY, Accept: "application/json" };
  }
  throw new Error("No ServiceM8 credential. Set SERVICEM8_API_KEY or SERVICEM8_ACCESS_TOKEN, or use mock mode.");
}

async function sm8(pathAndQuery: string, init: FetchInit = {}): Promise<Response> {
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
  };
}

export async function listJobs(query: string): Promise<JobRecord[]> {
  if (serviceMode() === "mock") {
    const q = query.trim().toLowerCase();
    return MOCK_JOBS.filter((job) => {
      if (!q) return true;
      return [job.jobNumber, job.companyName, job.address, job.description].join(" ").toLowerCase().includes(q);
    });
  }
  const filter = encodeURIComponent("active eq 1 and status eq 'Work Order'");
  const res = await sm8(`job.json?$filter=${filter}`);
  if (!res.ok) throw new Error(`ServiceM8 jobs failed (${res.status}).`);
  const rows = (await res.json()) as Record<string, unknown>[];
  const jobs = await Promise.all(
    (Array.isArray(rows) ? rows : []).map(async (row) => {
      let companyName = "";
      const companyUuid = asText(row.company_uuid);
      if (companyUuid) {
        try {
          const companyRes = await sm8(`company/${companyUuid}.json`);
          if (companyRes.ok) {
            const company = (await companyRes.json()) as Record<string, unknown>;
            companyName = asText(company.name);
          }
        } catch {
          companyName = "";
        }
      }
      return mapJob(row, companyName);
    }),
  );
  const q = query.trim().toLowerCase();
  const local = q
    ? jobs.filter((job) => [job.jobNumber, job.companyName, job.address].join(" ").toLowerCase().includes(q))
    : jobs;
  if (q && local.length === 0) {
    const one = await sm8(`job.json?$filter=${encodeURIComponent(`generated_job_id eq '${query.trim()}'`)}`);
    if (one.ok) {
      const extra = (await one.json()) as Record<string, unknown>[];
      if (Array.isArray(extra)) return extra.map((row) => mapJob(row));
    }
  }
  return local;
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

export async function listAttachments(jobUuid: string): Promise<AttachmentRecord[]> {
  if (serviceMode() === "mock") return MOCK_ATTACHMENTS[jobUuid] || [];
  const filter = encodeURIComponent(`related_object eq 'job' and related_object_uuid eq '${jobUuid}' and active eq 1`);
  const res = await sm8(`attachment.json?$filter=${filter}`);
  if (!res.ok) throw new Error(`ServiceM8 attachments failed (${res.status}).`);
  const rows = (await res.json()) as Record<string, unknown>[];
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    uuid: asText(row.uuid),
    name: asText(row.attachment_name || row.file_name || "attachment"),
    fileType: asText(row.file_type),
    contentType: asText(row.content_type || "application/octet-stream"),
  }));
}

export async function downloadAttachment(uuid: string): Promise<DownloadedFile> {
  if (serviceMode() === "mock") {
    const name = attachmentFile(uuid);
    if (!name) throw new Error("Sample attachment not found.");
    const bytes = await readFile(path.join(process.cwd(), "public", "samples", name));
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
    const dir = path.join(process.cwd(), ".data", "uploads");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, filename), bytes);
    const record = { uuid: `mock-${filename}`, filename, jobUuid, contentType, at: new Date().toISOString() };
    await writeFile(path.join(dir, `${filename}.json`), JSON.stringify(record, null, 2));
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
    const dir = path.join(process.cwd(), ".data", "uploads");
    await mkdir(dir, { recursive: true });
    const id = `note-${Date.now()}`;
    await writeFile(
      path.join(dir, `${id}.json`),
      JSON.stringify({ uuid: id, related_object: "job", related_object_uuid: jobUuid, note }, null, 2),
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
