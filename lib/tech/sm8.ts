import { accounts } from "@/lib/accounts";
import { serviceMode } from "@/lib/mode";
import { sm8 } from "@/lib/servicem8/client";
import { MOCK_JOBS } from "@/lib/servicem8/mock-data";
import { mentionHandle } from "./ids";
import { smsToken } from "./oauth";

/**
 * The ServiceM8 calls behind the tech tools. Every create uses a fixed record uuid (see ids.ts) and looks the record up
 * first, so a retry after a timeout never makes a second copy. Mock mode (no ServiceM8 key) keeps the records in memory.
 */
type Rec = Record<string, unknown>;
const asText = (v: unknown) => (v == null ? "" : String(v));
const mock = new Map<string, Rec>();
const mockFiles = new Map<string, { bytes: number; contentType: string }>();

export function resetTechMock(): void {
  mock.clear();
  mockFiles.clear();
  cache.clear();
  mockSms.length = 0;
}
export function mockRecords(object?: string): (Rec & { _object: string })[] {
  return [...mock.entries()].filter(([k]) => !object || k.startsWith(`${object}/`)).map(([k, v]) => ({ ...v, _object: k.split("/")[0] }));
}
/** Tests: put a record in the mock ServiceM8 (e.g. the office already closed a check-in). */
export function seedMock(object: string, uuid: string, rec: Rec): void {
  mock.set(`${object}/${uuid}`, { uuid, active: 1, ...rec });
}

function sm8Error(what: string, status: number, detail = ""): Error {
  return Object.assign(new Error(`ServiceM8 ${what} failed (${status}). ${detail}`.trim().slice(0, 240)), { status: status === 429 ? 503 : status >= 500 ? 502 : status });
}

export async function getRecord(object: string, uuid: string): Promise<Rec | null> {
  if (serviceMode() === "mock") {
    if (object === "job" && !mock.has(`job/${uuid}`)) {
      const j = MOCK_JOBS.find((x) => x.uuid === uuid);
      if (j) mock.set(`job/${uuid}`, { uuid, generated_job_id: j.jobNumber, status: j.status, job_address: j.address, job_description: j.description, work_done_description: "", active: 1, lat: -31.894, lng: 115.757 });
    }
    return mock.get(`${object}/${uuid}`) || null;
  }
  const res = await sm8(`${object}/${uuid}.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw sm8Error(`${object} read`, res.status);
  return (await res.json()) as Rec;
}

/** Create with a fixed uuid; if it already exists (an earlier try got through) return it as a duplicate. */
export async function createRecord(object: string, uuid: string, body: Rec): Promise<{ uuid: string; duplicate: boolean }> {
  const existing = await getRecord(object, uuid);
  if (existing) return { uuid, duplicate: true };
  if (serviceMode() === "mock") {
    mock.set(`${object}/${uuid}`, { active: 1, ...body, uuid, edit_date: new Date().toISOString() });
    return { uuid, duplicate: false };
  }
  const res = await sm8(`${object}.json`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, uuid }) });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // A lost response can still have created it.
    if (await getRecord(object, uuid).catch(() => null)) return { uuid, duplicate: true };
    throw sm8Error(`${object} create`, res.status, detail.slice(0, 160));
  }
  return { uuid: res.headers.get("x-record-uuid") || uuid, duplicate: false };
}

/** Partial update (only the fields given). */
export async function updateRecord(object: string, uuid: string, body: Rec): Promise<void> {
  if (serviceMode() === "mock") {
    const cur = mock.get(`${object}/${uuid}`);
    if (!cur) throw sm8Error(`${object} update`, 404);
    mock.set(`${object}/${uuid}`, { ...cur, ...body, edit_date: new Date().toISOString() });
    return;
  }
  const res = await sm8(`${object}/${uuid}.json`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw sm8Error(`${object} update`, res.status, (await res.text().catch(() => "")).slice(0, 160));
}

export type PhotoUpload = { uuid: string; jobUuid: string; name: string; bytes: Uint8Array; contentType: string; source: string; lat?: number | null; lng?: number | null; tags?: string; staffUuid?: string };

const EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/heic": ".heic", "video/mp4": ".mp4", "video/quicktime": ".mov", "application/pdf": ".pdf" };
export const extFor = (contentType: string, name = "") => EXT[contentType.toLowerCase()] || (name.match(/\.[A-Za-z0-9]{2,5}$/)?.[0] || ".jpg").toLowerCase();

/**
 * One file onto the job diary: single multipart POST with our uuid (documented). 409 = an earlier try created it:
 * if that record is active we're done, otherwise its file never arrived, so send the file to attachment/{uuid}.file.
 * Then (best effort) set created_by_staff_uuid so ServiceM8 shows the tech.
 */
export async function uploadFile(p: PhotoUpload): Promise<{ uuid: string; duplicate: boolean; attributed: boolean }> {
  const ext = extFor(p.contentType, p.name);
  const filename = p.name.toLowerCase().endsWith(ext) ? p.name : `${p.name}${ext}`;
  if (serviceMode() === "mock") {
    if (mock.has(`attachment/${p.uuid}`)) return { uuid: p.uuid, duplicate: true, attributed: true };
    mock.set(`attachment/${p.uuid}`, { uuid: p.uuid, active: 1, related_object: "job", related_object_uuid: p.jobUuid, attachment_name: filename, file_type: ext, attachment_source: p.source, lat: p.lat ?? "", lng: p.lng ?? "", created_by_staff_uuid: p.staffUuid || "", tags: p.tags || "" });
    mockFiles.set(p.uuid, { bytes: p.bytes.length, contentType: p.contentType });
    return { uuid: p.uuid, duplicate: false, attributed: true };
  }
  const form = new FormData();
  form.set("uuid", p.uuid);
  form.set("related_object", "job");
  form.set("related_object_uuid", p.jobUuid);
  form.set("attachment_name", filename);
  if (p.source) form.set("attachment_source", p.source);
  if (p.tags) form.set("tags", p.tags);
  if (p.lat != null && p.lng != null && Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
    form.set("lat", String(p.lat));
    form.set("lng", String(p.lng));
  }
  form.set("file", new Blob([Buffer.from(p.bytes)], { type: p.contentType }), filename);
  const res = await sm8("attachment.json", { method: "POST", body: form });
  let duplicate = false;
  if (res.status === 409) {
    duplicate = true;
    const rec = await getRecord("attachment", p.uuid);
    if (!rec || asText(rec.active) !== "1") {
      const f = new FormData();
      f.set("file", new Blob([Buffer.from(p.bytes)], { type: p.contentType }), filename);
      const up = await sm8(`attachment/${p.uuid}.file`, { method: "POST", body: f });
      if (!up.ok) throw sm8Error("photo file upload", up.status, (await up.text().catch(() => "")).slice(0, 160));
    }
  } else if (res.status !== 200 && res.status !== 201) {
    throw sm8Error("photo upload", res.status, (await res.text().catch(() => "")).slice(0, 160));
  }
  let attributed = false;
  if (p.staffUuid) {
    try {
      await updateRecord("attachment", p.uuid, { created_by_staff_uuid: p.staffUuid });
      // ServiceM8 accepts the update but may keep the API user as the creator: only report what it actually shows.
      attributed = asText((await getRecord("attachment", p.uuid))?.created_by_staff_uuid) === p.staffUuid;
    } catch {
      attributed = false;
    }
  }
  return { uuid: p.uuid, duplicate, attributed };
}

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export type CatalogueItem = { uuid: string; name: string; itemNumber: string; price: string; cost: string; taxRateUuid: string; priceIncludesTax: string };

const MOCK_CATALOGUE: CatalogueItem[] = [
  { uuid: "mat-mc4", name: "MC4 connector pair (genuine, matched to panel)", itemNumber: "MC4-PAIR", price: "12.50", cost: "6.00", taxRateUuid: "tax-gst", priceIncludesTax: "0" },
  { uuid: "mat-iso", name: "Isolator DC 4P 1200V roof", itemNumber: "ISO-DC-4P", price: "95.00", cost: "48.00", taxRateUuid: "tax-gst", priceIncludesTax: "0" },
  { uuid: "mat-cable", name: "Solar DC cable 4 mm² red (per m)", itemNumber: "DC4-RED", price: "3.20", cost: "1.10", taxRateUuid: "tax-gst", priceIncludesTax: "0" },
];

/** Active catalogue items (server side only: prices never go to the phone). */
export async function catalogue(): Promise<CatalogueItem[]> {
  if (serviceMode() === "mock") return MOCK_CATALOGUE;
  return cached("catalogue", 10 * 60_000, async () => {
    const res = await sm8(`material.json?%24filter=${encodeURIComponent("active eq 1")}`);
    if (!res.ok) throw sm8Error("materials catalogue", res.status);
    return ((await res.json()) as Rec[])
      .filter((m) => asText(m.active) === "1" && asText(m.name).trim())
      .map((m) => ({ uuid: asText(m.uuid), name: asText(m.name).trim(), itemNumber: asText(m.item_number), price: asText(m.price || "0"), cost: asText(m.cost || "0"), taxRateUuid: asText(m.tax_rate_uuid), priceIncludesTax: asText(m.price_includes_taxes || "0") }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

export type MentionStaff = { uuid: string; name: string; handle: string };

/** Active ServiceM8 staff for the @mention picker. */
export async function mentionStaff(): Promise<MentionStaff[]> {
  if (serviceMode() === "mock") {
    return accounts().filter((a) => a.sm8Uuid).map((a) => {
      const [first, ...rest] = a.name.split(" ");
      return { uuid: a.sm8Uuid, name: a.name, handle: mentionHandle(first, rest.join("")) };
    });
  }
  return cached("staff", 30 * 60_000, async () => {
    const res = await sm8("staff.json");
    if (!res.ok) throw sm8Error("staff list", res.status);
    return ((await res.json()) as Rec[])
      .filter((s) => asText(s.active) === "1" && (asText(s.first) || asText(s.last)))
      .map((s) => ({ uuid: asText(s.uuid), name: `${asText(s.first)} ${asText(s.last)}`.trim(), handle: mentionHandle(asText(s.first), asText(s.last)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

/** JobActivity rows for a job (bookings and check-ins). */
export async function jobActivities(jobUuid: string): Promise<Rec[]> {
  if (serviceMode() === "mock") return mockRecords("jobactivity").filter((r) => r.job_uuid === jobUuid && asText(r.active) !== "0");
  const res = await sm8(`jobactivity.json?%24filter=${encodeURIComponent(`job_uuid eq '${jobUuid}' and active eq 1`)}`);
  if (!res.ok) throw sm8Error("job activities", res.status);
  return (await res.json()) as Rec[];
}

/** Material lines on a job, names and quantities only. */
export async function jobMaterials(jobUuid: string): Promise<{ uuid: string; name: string; qty: string; materialUuid: string }[]> {
  const rows = serviceMode() === "mock"
    ? mockRecords("jobmaterial").filter((r) => r.job_uuid === jobUuid)
    : await (async () => {
        const res = await sm8(`jobmaterial.json?%24filter=${encodeURIComponent(`job_uuid eq '${jobUuid}'`)}`);
        if (!res.ok) throw sm8Error("job materials", res.status);
        return (await res.json()) as Rec[];
      })();
  return rows.filter((r) => asText(r.active) !== "0").map((r) => ({ uuid: asText(r.uuid), name: asText(r.name), qty: asText(r.quantity), materialUuid: asText(r.material_uuid) }));
}

/**
 * Open ServiceM8 check-ins (recorded job activity with no end time) started since `sinceDay` (Perth YYYY-MM-DD),
 * for one staff member or everyone. This is what the ServiceM8 app writes when a tech checks in, so it's the source of truth.
 */
export async function openRecordedActivities(sinceDay: string, staffUuid?: string): Promise<Rec[]> {
  const open = (r: Rec) => asText(r.activity_was_recorded) === "1" && asText(r.active) !== "0" && (!r.end_date || asText(r.end_date).startsWith("0000")) && asText(r.start_date).slice(0, 10) >= sinceDay && (!staffUuid || r.staff_uuid === staffUuid);
  if (serviceMode() === "mock") return mockRecords("jobactivity").filter(open);
  const f = `activity_was_recorded eq 1 and active eq 1 and start_date gt '${sinceDay} 00:00:00'${staffUuid ? ` and staff_uuid eq '${staffUuid}'` : ""}`;
  const res = await sm8(`jobactivity.json?%24filter=${encodeURIComponent(f)}`);
  if (!res.ok) throw sm8Error("open check-ins", res.status);
  return ((await res.json()) as Rec[]).filter(open);
}

/** The job contact's name and mobile (for the on-my-way SMS). Mock mode gives a fictional ACMA test number. */
export async function jobContactMobile(jobUuid: string): Promise<{ first: string; name: string; mobile: string } | null> {
  if (serviceMode() === "mock") {
    const c = mockRecords("jobcontact").find((r) => r.job_uuid === jobUuid);
    // 0491 570 xxx is ACMA's reserved fictional mobile range: safe for demos.
    return c ? { first: asText(c.first), name: `${asText(c.first)} ${asText(c.last)}`.trim(), mobile: asText(c.mobile) } : { first: "Pat", name: "Pat Demo", mobile: "0491 570 156" };
  }
  const res = await sm8(`jobcontact.json?%24filter=${encodeURIComponent(`job_uuid eq '${jobUuid}' and active eq 1`)}`);
  if (!res.ok) throw sm8Error("job contact", res.status);
  const rows = (await res.json()) as Rec[];
  const pick = rows.find((r) => asText(r.type).toUpperCase() === "JOB" && r.mobile) || rows.find((r) => r.mobile) || rows[0];
  return pick ? { first: asText(pick.first), name: `${asText(pick.first)} ${asText(pick.last)}`.trim(), mobile: asText(pick.mobile) } : null;
}

/** ServiceM8 SMS templates (name + text) and the business name, for the on-my-way wording. Cached 30 min. */
export async function smsSetup(): Promise<{ vendor: string; templates: { name: string; message: string }[] }> {
  if (serviceMode() === "mock") return { vendor: "Infinity Electrical (mock)", templates: [] };
  return cached("sms-setup", 30 * 60_000, async () => {
    const [t, v] = await Promise.all([sm8("smstemplate.json"), sm8("vendor.json")]);
    const templates = t.ok ? ((await t.json()) as Rec[]).filter((r) => asText(r.active) !== "0").map((r) => ({ name: asText(r.name), message: asText(r.message) })) : [];
    const vRows = v.ok ? ((await v.json()) as Rec[] | Rec) : [];
    const vendor = asText((Array.isArray(vRows) ? vRows[0] : vRows)?.name);
    return { vendor, templates };
  });
}

export type SmsSend = { sent: boolean; dryRun: boolean; reason?: string; status?: number };
const mockSms: { to: string; message: string; jobUuid: string }[] = [];
export const mockSmsLog = () => mockSms;

/**
 * Send through ServiceM8's own SMS (Messaging API, POST /platform_service_sms with regardingJobUUID so it lands in the job diary).
 * ServiceM8 only allows this for an OAuth Public Application with the publish_sms scope; the API key can't send. So this uses
 * the office-connected OAuth token (see oauth.ts) and ONLY here; everything else stays on the API key. With no token it's a dry run.
 */
export async function sendSm8Sms(to: string, message: string, jobUuid: string): Promise<SmsSend> {
  if (serviceMode() === "mock") {
    mockSms.push({ to, message, jobUuid });
    return { sent: true, dryRun: false };
  }
  let token = await smsToken();
  if (!token) return { sent: false, dryRun: true, reason: "ServiceM8 isn't connected for texts yet (office: Tech tools → Connect ServiceM8). Nothing was sent." };
  const call = (t: string) =>
    fetch("https://api.servicem8.com/platform_service_sms", {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ to, message, regardingJobUUID: jobUuid }),
    });
  let res: Response;
  try {
    res = await call(token);
    if (res.status === 401) {
      token = await smsToken(true);
      if (!token) return { sent: false, dryRun: true, reason: "The ServiceM8 text connection expired. Ask the office to reconnect it (Tech tools). Nothing was sent." };
      res = await call(token);
    }
  } catch {
    throw Object.assign(new Error("No answer from ServiceM8, so the text may or may not have gone. Check the job diary in ServiceM8 before trying again."), { status: 502 });
  }
  if (res.status === 429) throw Object.assign(new Error("ServiceM8's text limit was reached. Try again later or call the customer."), { status: 503 });
  if (res.status === 401 || res.status === 403) return { sent: false, dryRun: true, reason: "ServiceM8 refused the text permission. Ask the office to reconnect ServiceM8 for texts. Nothing was sent.", status: res.status };
  if (!res.ok) throw sm8Error("SMS send", res.status, (await res.text().catch(() => "")).slice(0, 160));
  return { sent: true, dryRun: false, status: res.status };
}
