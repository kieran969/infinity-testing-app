import { accountById, accounts, type Account } from "@/lib/accounts";
import type { Session } from "@/lib/auth";
import { readEnv } from "@/lib/env";
import { serviceMode } from "@/lib/mode";
import { renderSignoff } from "@/lib/pdf/signoff";
import { notifyAdmins, notifyStaff } from "@/lib/push/notify";
import type { UsageLine } from "@/lib/stock/core";
import { st } from "@/lib/stock/store";
import { ValidationError } from "@/lib/timesheets/types";
import { cleanClientId, fromSm8Time, recordUuid, sm8Time } from "./ids";
import { auMobile, ETA_CHOICES, maskMobile, onMyWayText, smsBlocked } from "./phone";
import { catalogue, createRecord, getRecord, jobActivities, jobContactMobile, jobMaterials, mentionStaff, openRecordedActivities, sendSm8Sms, smsSetup, updateRecord, uploadFile } from "./sm8";
import { tech } from "./store";
import { TECH_FEATURES, type Checkin, type TechFeature, type TechMode, type TechResult, type TechSettings } from "./types";

/**
 * Tech actions that replace the ServiceM8 tech app. Each one: resolve who and which job, check the switch/allowlist,
 * return the stored result if this clientId already ran, write to ServiceM8 with fixed record uuids, record and log.
 * ServiceM8 can't take the author of a note/material from an API key, so the tech's name goes in the text.
 */
type Rec = Record<string, unknown>;
const asText = (v: unknown) => (v == null ? "" : String(v));
export const APP_TAG = "Infinity App";
const OPEN_END = "0000-00-00 00:00:00";

export type Actor = { id: string; name: string; sm8Uuid: string };

export function modeFor(settings: TechSettings, feature: TechFeature, jobNumber: string): TechMode {
  if (!settings.features[feature]) return "off";
  if (serviceMode() === "mock") return "mock";
  const n = jobNumber.replace(/^#/, "");
  return settings.allJobs || settings.allowJobs.includes(n) ? "live" : "not-enabled";
}

export function modesFor(settings: TechSettings, jobNumber: string): Record<TechFeature, TechMode> {
  return Object.fromEntries(TECH_FEATURES.map((f) => [f, modeFor(settings, f, jobNumber)])) as Record<TechFeature, TechMode>;
}

/** The signed-in tech, or (office/admin testing only) the staff member they act as. */
export function actorFor(session: Session, actAs?: unknown): Actor {
  let acc: Account | undefined;
  if (typeof actAs === "string" && actAs && actAs !== session.staffId) {
    if (session.role !== "admin") throw Object.assign(new Error("Only the office can act for someone else."), { status: 403 });
    acc = accountById(actAs);
  } else acc = accountById(session.staffId);
  if (!acc || !acc.sm8Uuid) {
    throw Object.assign(new Error("Your login isn't linked to a ServiceM8 staff member yet, so ServiceM8 couldn't show who did this. Ask the office to link it (Office → Staff)."), { status: 422 });
  }
  return { id: acc.id, name: acc.name, sm8Uuid: acc.sm8Uuid };
}

type Ctx = { job: Rec; jobUuid: string; jobNumber: string; mode: TechMode; actor: Actor; settings: TechSettings };

async function context(session: Session, jobUuid: unknown, feature: TechFeature, actAs?: unknown): Promise<Ctx> {
  if (typeof jobUuid !== "string" || !/^[A-Za-z0-9-]{4,60}$/.test(jobUuid)) throw new ValidationError({ jobUuid: "Missing job." });
  const actor = actorFor(session, actAs);
  const job = await getRecord("job", jobUuid);
  if (!job || asText(job.active) === "0") throw Object.assign(new Error("Job not found in ServiceM8."), { status: 404 });
  const jobNumber = asText(job.generated_job_id);
  const settings = await tech("getSettings");
  const mode = modeFor(settings, feature, jobNumber);
  if (mode === "off") throw Object.assign(new Error(`${feature} is switched off in the app. Use ServiceM8 for now.`), { status: 403, code: "off" });
  if (mode === "not-enabled") throw Object.assign(new Error(`Sending ${feature} to ServiceM8 isn't switched on for job ${jobNumber} yet. Use the ServiceM8 app for this job.`), { status: 403, code: "not-enabled" });
  return { job, jobUuid, jobNumber, mode, actor, settings };
}

async function once(clientId: string, kind: string, ctx: Ctx, fn: () => Promise<TechResult>): Promise<TechResult> {
  const hit = await tech("getResult", clientId);
  if (hit) return { ...(hit as TechResult), duplicate: true };
  let out: TechResult;
  try {
    out = await fn();
  } catch (error) {
    await tech("log", { staffId: ctx.actor.id, jobUuid: ctx.jobUuid, jobNumber: ctx.jobNumber, kind, ok: false, mode: ctx.mode, detail: (error as Error).message }).catch(() => undefined);
    throw error;
  }
  if (out.ok) await tech("saveResult", clientId, kind, ctx.jobUuid, ctx.actor.id, out);
  await tech("log", { staffId: ctx.actor.id, jobUuid: ctx.jobUuid, jobNumber: ctx.jobNumber, kind, ok: out.ok, mode: ctx.mode, detail: out.conflict || out.refs.join(" ") }).catch(() => undefined);
  return out;
}

function atFrom(v: unknown, now = new Date()): Date {
  if (v == null || v === "") return now;
  const t = Date.parse(String(v));
  if (Number.isNaN(t)) throw new ValidationError({ at: "Bad time." });
  if (t > now.getTime() + 5 * 60_000) throw new ValidationError({ at: "That time is in the future. Check the phone's clock." });
  if (t < now.getTime() - 7 * 86400_000) throw new ValidationError({ at: "That's more than 7 days ago. Ask the office to fix it in ServiceM8." });
  return new Date(t);
}

const label = (actor: Actor) => `${actor.name} (${APP_TAG})`;

// ---------- check in / out ----------

async function closeActivity(c: Checkin, end: Date, by: string): Promise<{ closed: boolean; conflict?: string }> {
  const rec = await getRecord("jobactivity", c.activityUuid);
  if (!rec) {
    await tech("closeCheckin", c.activityUuid, end.toISOString(), "missing");
    return { closed: false, conflict: "That check-in is no longer in ServiceM8 (the office may have removed it)." };
  }
  const existingEnd = fromSm8Time(rec.end_date);
  if (existingEnd) {
    // The office (or the ServiceM8 app) already set a check-out time: keep theirs.
    await tech("closeCheckin", c.activityUuid, existingEnd, "servicem8");
    return { closed: false, conflict: `Already checked out in ServiceM8 at ${asText(rec.end_date).slice(11, 16)}. Kept that time.` };
  }
  const start = Date.parse(c.startAt);
  const endAt = new Date(Math.max(end.getTime(), start + 60_000));
  await updateRecord("jobactivity", c.activityUuid, { end_date: sm8Time(endAt) });
  await tech("closeCheckin", c.activityUuid, endAt.toISOString(), by);
  return { closed: true };
}

const perthDay = (d: Date) => sm8Time(d).slice(0, 10);

/**
 * ServiceM8 is the one source of truth for who is checked in. Pull this tech's open ServiceM8 check-ins (from the
 * ServiceM8 app, the office, or this app) into the app, and drop app check-ins that ServiceM8 has since closed.
 * Only jobs switched on for the app are adopted (so reminders only cover those); others are reported, never touched.
 */
export async function syncFromSm8(actor: Actor, settings: TechSettings, now = new Date()): Promise<{ adopted: number; closed: number; elsewhere: { jobUuid: string; jobNumber: string; startAt: string }[] }> {
  const since = perthDay(new Date(now.getTime() - 3 * 86400_000));
  const rows = await openRecordedActivities(since, actor.sm8Uuid);
  const openSm8 = new Set(rows.map((r) => asText(r.uuid)));
  let adopted = 0;
  let closed = 0;
  const elsewhere: { jobUuid: string; jobNumber: string; startAt: string }[] = [];
  for (const r of rows) {
    const uuid = asText(r.uuid);
    const known = await tech("getCheckin", uuid);
    if (known && !known.endAt) continue;
    if (known?.endAt) continue; // the app closed it; ServiceM8 may lag a moment
    const job = await getRecord("job", asText(r.job_uuid));
    const jobNumber = asText(job?.generated_job_id);
    const startAt = fromSm8Time(r.start_date) || now.toISOString();
    const mode = modeFor(settings, "checkin", jobNumber);
    if (mode === "live" || mode === "mock") {
      await tech("saveCheckin", { activityUuid: uuid, clientId: `sm8:${uuid}`, staffId: actor.id, staffName: actor.name, jobUuid: asText(r.job_uuid), jobNumber, startAt });
      adopted++;
    } else elsewhere.push({ jobUuid: asText(r.job_uuid), jobNumber, startAt });
  }
  for (const c of await tech("openCheckins", actor.id)) {
    if (openSm8.has(c.activityUuid)) continue;
    if (Date.parse(c.startAt) < now.getTime() - 3 * 86400_000 + 3600_000) continue; // outside the lookup window: check it directly
    const rec = await getRecord("jobactivity", c.activityUuid);
    const end = rec ? fromSm8Time(rec.end_date) : null;
    if (!rec || asText(rec.active) === "0" || end) {
      await tech("closeCheckin", c.activityUuid, end || now.toISOString(), rec ? "servicem8" : "missing");
      closed++;
    }
  }
  return { adopted, closed, elsewhere };
}

export async function checkIn(session: Session, b: Rec, now = new Date()): Promise<TechResult> {
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "checkin", b.actAs);
  const at = atFrom(b.at, now);
  return once(clientId, "checkin", ctx, async () => {
    const refs: string[] = [];
    // ServiceM8 first: if they're already checked in there (e.g. from the ServiceM8 app), reflect it rather than make a second one.
    const synced = await syncFromSm8(ctx.actor, ctx.settings, now);
    const open = await tech("openCheckins", ctx.actor.id);
    const here = open.find((c) => c.jobUuid === ctx.jobUuid);
    if (here) {
      const fromSm8 = here.clientId.startsWith("sm8:");
      return { ok: true, kind: "checkin", mode: ctx.mode, refs: [`jobactivity:${here.activityUuid}:existing`], activityUuid: here.activityUuid, startAt: here.startAt, reflected: fromSm8, conflict: fromSm8 ? `ServiceM8 already shows you checked in here since ${sm8Time(here.startAt).slice(11, 16)}. Using that check-in.` : "You were already checked in here." };
    }
    if (synced.elsewhere.length) refs.push(...synced.elsewhere.map((e) => `still-open-in-servicem8:job-${e.jobNumber}`));
    // Checking in somewhere else checks you out of the last job at the same moment (as the ServiceM8 app does) - only on jobs switched on for the app.
    for (const c of open) {
      const r = await closeActivity(c, at, "auto-chain");
      refs.push(`checkout:${c.activityUuid}${r.conflict ? ":kept-servicem8" : ""}`);
    }
    const uuid = recordUuid("checkin", clientId);
    const travel = Number(b.travelSec);
    const dist = Number(b.travelM);
    const body: Rec = {
      job_uuid: ctx.jobUuid,
      staff_uuid: ctx.actor.sm8Uuid,
      start_date: sm8Time(at),
      end_date: OPEN_END,
      activity_was_recorded: 1,
      activity_was_scheduled: 0,
      has_been_opened: 1,
      has_been_opened_timestamp: sm8Time(at),
      active: 1,
    };
    if (Number.isFinite(travel) && travel > 0 && travel < 4 * 3600) body.travel_time_in_seconds = Math.round(travel);
    if (Number.isFinite(dist) && dist > 0 && dist < 400_000) body.travel_distance_in_meters = Math.round(dist);
    const made = await createRecord("jobactivity", uuid, body);
    await tech("saveCheckin", { activityUuid: uuid, clientId, staffId: ctx.actor.id, staffName: ctx.actor.name, jobUuid: ctx.jobUuid, jobNumber: ctx.jobNumber, startAt: at.toISOString() });
    refs.unshift(`jobactivity:${uuid}${made.duplicate ? ":existing" : ""}`);
    return { ok: true, kind: "checkin", mode: ctx.mode, refs, activityUuid: uuid, startAt: at.toISOString(), jobNumber: ctx.jobNumber };
  });
}

export async function checkOut(session: Session, b: Rec, now = new Date()): Promise<TechResult> {
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "checkin", b.actAs);
  const at = atFrom(b.at, now);
  return once(clientId, "checkout", ctx, async () => {
    const wanted = typeof b.checkinClientId === "string" && b.checkinClientId && !b.checkinClientId.startsWith("sm8:") ? recordUuid("checkin", cleanClientId(b.checkinClientId)) : typeof b.checkinClientId === "string" && b.checkinClientId.startsWith("sm8:") ? b.checkinClientId.slice(4) : "";
    await syncFromSm8(ctx.actor, ctx.settings, now).catch(() => undefined);
    const open = await tech("openCheckins", ctx.actor.id);
    const c = (wanted && ((await tech("getCheckin", wanted)) || null)) || open.find((x) => x.jobUuid === ctx.jobUuid) || null;
    if (!c) return { ok: true, kind: "checkout", mode: ctx.mode, refs: [], conflict: "You weren't checked in on this job." };
    if (c.endAt) return { ok: true, kind: "checkout", mode: ctx.mode, refs: [`jobactivity:${c.activityUuid}`], conflict: "Already checked out.", endAt: c.endAt };
    const r = await closeActivity(c, at, "app");
    const after = await tech("getCheckin", c.activityUuid);
    return { ok: true, kind: "checkout", mode: ctx.mode, refs: [`jobactivity:${c.activityUuid}`], conflict: r.conflict, endAt: after?.endAt || at.toISOString() };
  });
}

/** Mark today's ServiceM8 booking(s) for this tech as opened (the "seen" tick the office uses). Best effort. */
export async function markOpened(session: Session, b: Rec, now = new Date()): Promise<{ marked: number }> {
  const ctx = await context(session, b.jobUuid, "checkin", b.actAs);
  const today = sm8Time(now).slice(0, 10);
  const rows = (await jobActivities(ctx.jobUuid)).filter((r) => asText(r.staff_uuid) === ctx.actor.sm8Uuid && asText(r.activity_was_scheduled) === "1" && asText(r.has_been_opened) !== "1" && asText(r.start_date).slice(0, 10) === today);
  for (const r of rows) await updateRecord("jobactivity", asText(r.uuid), { has_been_opened: 1, has_been_opened_timestamp: sm8Time(now) });
  return { marked: rows.length };
}

// ---------- notes ----------

export async function addNote(session: Session, b: Rec): Promise<TechResult> {
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "notes", b.actAs);
  const raw = asText(b.text).trim();
  if (!raw) throw new ValidationError({ text: "Type a note." });
  if (raw.length > 4000) throw new ValidationError({ text: "Keep notes under 4000 characters." });
  return once(clientId, "note", ctx, async () => {
    const uuid = recordUuid("note", clientId);
    const note = `${label(ctx.actor)}: ${raw}`;
    const made = await createRecord("note", uuid, { related_object: "job", related_object_uuid: ctx.jobUuid, note, action_required: b.actionRequired ? "1" : "0", active: 1 });
    const pinged = made.duplicate ? [] : await pingMentions(raw, ctx);
    return { ok: true, kind: "note", mode: ctx.mode, refs: [`note:${uuid}${made.duplicate ? ":existing" : ""}`], noteUuid: uuid, mentioned: pinged };
  });
}

/** App push to anyone @mentioned who uses the app (ServiceM8 may or may not notify for API notes). */
async function pingMentions(text: string, ctx: Ctx): Promise<string[]> {
  const handles = [...new Set((text.match(/@[A-Za-z0-9'-]+/g) || []).map((h) => h.toLowerCase()))];
  if (!handles.length) return [];
  try {
    const staff = await mentionStaff();
    const uuids = staff.filter((s) => handles.includes(s.handle.toLowerCase())).map((s) => s.uuid);
    const ids = accounts().filter((a) => a.sm8Uuid && uuids.includes(a.sm8Uuid) && a.id !== ctx.actor.id).map((a) => a.id);
    if (ids.length) await notifyStaff(ids, { title: `${ctx.actor.name} mentioned you`, body: `Job ${ctx.jobNumber}: ${text.slice(0, 120)}`, url: `/jobs/${ctx.jobUuid}?tab=notes`, tag: `mention-${ctx.jobUuid}` }, "tech-mention");
    return ids;
  } catch {
    return [];
  }
}

// ---------- photos ----------

export const PHOTO_SOURCES: Record<string, string> = { camera: "Photo", library: "PHOTO_LIBRARY", checkout: "PHOTO_LIBRARY_ON_CHECKOUT", document: "DOCUMENT", video: "VIDEO" };
export const MAX_FILE_BYTES = 30 * 1024 * 1024;

export async function addPhoto(session: Session, b: Rec & { bytes: Uint8Array; contentType: string }, now = new Date()): Promise<TechResult> {
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "photos", b.actAs);
  if (!b.bytes?.length) throw new ValidationError({ file: "The photo is empty." });
  if (b.bytes.length > MAX_FILE_BYTES) throw new ValidationError({ file: "That file is over 30 MB." });
  if (!/^(image\/(jpeg|png|webp|heic)|video\/(mp4|quicktime)|application\/pdf)$/i.test(b.contentType)) throw new ValidationError({ file: "Only photos (JPG/PNG), MP4/MOV videos or PDFs." });
  const at = atFrom(b.at, now);
  return once(clientId, "photo", ctx, async () => {
    const uuid = recordUuid("photo", clientId);
    const stamp = sm8Time(at).replace(/[-:]/g, "").replace(" ", "-").slice(0, 13);
    const lat = b.lat == null || b.lat === "" ? null : Number(b.lat);
    const lng = b.lng == null || b.lng === "" ? null : Number(b.lng);
    const r = await uploadFile({
      uuid, jobUuid: ctx.jobUuid, name: `${ctx.jobNumber}-${stamp}-${clientId.slice(-4)}`, bytes: b.bytes, contentType: b.contentType,
      source: PHOTO_SOURCES[asText(b.source)] || "Photo", lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null, tags: APP_TAG, staffUuid: ctx.actor.sm8Uuid,
    });
    return { ok: true, kind: "photo", mode: ctx.mode, refs: [`attachment:${uuid}${r.duplicate ? ":existing" : ""}`], attachmentUuid: uuid, attributed: r.attributed };
  });
}

// ---------- materials ----------

/** Catalogue for the phone: names and item numbers only. Never prices or costs. */
export async function phoneCatalogue(): Promise<{ uuid: string; name: string; code: string }[]> {
  return (await catalogue()).map((m) => ({ uuid: m.uuid, name: m.name, code: m.itemNumber }));
}

/**
 * ServiceM8 checks a job material's displayed (on-screen) price against its own sum. Catalogue prices are ex-tax for
 * almost every item, so show them ex-tax; for an inc-tax item, show the inc-tax price. If ServiceM8 still expects a
 * different displayed amount it says which; use that once (it's ServiceM8's own figure for the same catalogue price).
 */
function displayed(m: { price: string; cost: string; priceIncludesTax: string }): Rec {
  const inc = asText(m.priceIncludesTax) === "1";
  return { displayed_amount: m.price, displayed_cost: m.cost, displayed_amount_is_tax_inclusive: inc ? "1" : "0" };
}
async function createJobMaterial(uuid: string, body: Rec): Promise<{ uuid: string; duplicate: boolean }> {
  try {
    return await createRecord("jobmaterial", uuid, body);
  } catch (error) {
    const want = /displayed_amount is incorrect\. Expected \[(-?[0-9.]+)\]/.exec((error as Error).message)?.[1];
    if (!want) throw error;
    return createRecord("jobmaterial", uuid, { ...body, displayed_amount: want });
  }
}

export async function addMaterials(session: Session, b: Rec): Promise<TechResult> {
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "materials", b.actAs);
  const lines = (Array.isArray(b.lines) ? b.lines : []) as { materialUuid?: unknown; qty?: unknown }[];
  if (!lines.length) throw new ValidationError({ lines: "Add at least one item." });
  if (lines.length > 40) throw new ValidationError({ lines: "Up to 40 items at a time." });
  const cat = new Map((await catalogue()).map((m) => [m.uuid, m]));
  const picked = lines.map((l, i) => {
    const m = cat.get(asText(l.materialUuid));
    const qty = Math.round(Number(l.qty) * 100) / 100;
    if (!m) throw new ValidationError({ [`lines.${i}`]: "That item isn't in the ServiceM8 catalogue any more." });
    if (!(qty > 0) || qty > 9999) throw new ValidationError({ [`lines.${i}`]: "Enter a quantity." });
    return { m, qty };
  });
  return once(clientId, "materials", ctx, async () => {
    const refs: string[] = [];
    const usage: UsageLine[] = [];
    for (let i = 0; i < picked.length; i++) {
      const { m, qty } = picked[i];
      const uuid = recordUuid("material", clientId, i);
      // Price/cost/tax come from the catalogue on the server, exactly as if added from the catalogue in ServiceM8.
      const made = await createJobMaterial(uuid, { job_uuid: ctx.jobUuid, material_uuid: m.uuid, name: m.name, quantity: String(qty), price: m.price, cost: m.cost, tax_rate_uuid: m.taxRateUuid, active: 1, ...displayed(m) });
      refs.push(`jobmaterial:${uuid}${made.duplicate ? ":existing" : ""}`);
      usage.push({ uuid, jobUuid: ctx.jobUuid, jobNumber: ctx.jobNumber, staffId: ctx.actor.id, name: m.name, code: m.itemNumber, qty, at: new Date().toISOString() });
    }
    const list = picked.map((p) => `${p.qty} x ${p.m.name}`).join("; ");
    const noteUuid = recordUuid("material-note", clientId);
    await createRecord("note", noteUuid, { related_object: "job", related_object_uuid: ctx.jobUuid, note: `${label(ctx.actor)}: materials used: ${list}`, action_required: "0", active: 1 });
    refs.push(`note:${noteUuid}`);
    let stock: { uuid: string; status: string; location: string | null }[] = [];
    try {
      stock = await st("recordAppUsage", usage, ctx.actor.id);
    } catch (error) {
      refs.push(`stock-error:${(error as Error).message.slice(0, 80)}`);
    }
    const afterComplete = asText(ctx.job.status) === "Completed";
    if (afterComplete) await notifyAdmins({ title: "Materials added after completion", body: `Job ${ctx.jobNumber}: ${ctx.actor.name} added ${list.slice(0, 120)}. Check the invoice.`, url: "/admin" }, "tech-materials-late").catch(() => undefined);
    return { ok: true, kind: "materials", mode: ctx.mode, refs, lines: picked.map((p, i) => ({ name: p.m.name, qty: p.qty, stock: stock[i]?.status || "not-recorded" })), afterComplete };
  });
}

// ---------- complete ----------

export async function completeJob(session: Session, b: Rec, now = new Date()): Promise<TechResult> {
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "complete", b.actAs);
  const workDone = asText(b.workDone).trim();
  if (workDone.length < 5) throw new ValidationError({ workDone: "Describe the work done before completing the job." });
  if (workDone.length > 6000) throw new ValidationError({ workDone: "Keep it under 6000 characters." });
  const sig = b.signature as { name?: unknown; mime?: unknown; base64?: unknown } | null | undefined;
  if (sig && (!asText(sig.name).trim() || !asText(sig.base64))) throw new ValidationError({ signature: "Add the customer's name and signature, or skip the signature." });
  const at = atFrom(b.at, now);
  return once(clientId, "complete", ctx, async () => {
    const refs: string[] = [];
    const fresh = (await getRecord("job", ctx.jobUuid)) || ctx.job;
    const status = asText(fresh.status);
    const wdd = asText(fresh.work_done_description).trim();
    if (status !== "Work Order") {
      const already = status === "Completed" && wdd.includes(workDone);
      return { ok: already, kind: "complete", mode: ctx.mode, refs, status, conflict: already ? "Already completed." : `ServiceM8 shows this job as "${status}" already, so it wasn't completed again from the app. Check with the office if that looks wrong.` };
    }
    // Check out of this job first (same moment).
    for (const c of (await tech("openCheckins", ctx.actor.id)).filter((x) => x.jobUuid === ctx.jobUuid)) {
      const r = await closeActivity(c, at, "complete");
      refs.push(`checkout:${c.activityUuid}${r.conflict ? ":kept-servicem8" : ""}`);
    }
    if (sig) {
      const pdf = await renderSignoff({ jobNumber: ctx.jobNumber, address: asText(fresh.job_address), workDone, techName: ctx.actor.name, customerName: asText(sig.name).trim().slice(0, 80), signature: { mime: asText(sig.mime) || "image/png", base64: asText(sig.base64) }, at, photos: Number(b.photos) || 0 });
      const uuid = recordUuid("signoff", clientId);
      await uploadFile({ uuid, jobUuid: ctx.jobUuid, name: `${ctx.jobNumber}-customer-sign-off-${sm8Time(at).slice(0, 10)}`, bytes: pdf, contentType: "application/pdf", source: "DOCUMENT", tags: APP_TAG, staffUuid: ctx.actor.sm8Uuid });
      refs.push(`attachment:${uuid}`);
    }
    // Append, never overwrite what the office already wrote.
    const stamp = sm8Time(at).slice(0, 10).split("-").reverse().join("/");
    const nextWdd = !wdd ? workDone : wdd.includes(workDone) ? wdd : `${wdd}\n\n${ctx.actor.name}, ${stamp}: ${workDone}`;
    await updateRecord("job", ctx.jobUuid, { status: "Completed", work_done_description: nextWdd });
    refs.push(`job:${ctx.jobUuid}:Completed`);
    const noteUuid = recordUuid("complete-note", clientId);
    await createRecord("note", noteUuid, { related_object: "job", related_object_uuid: ctx.jobUuid, note: `${label(ctx.actor)}: completed the job.${sig ? ` Customer sign-off: ${asText(sig.name).trim()}.` : ""}\nWork done: ${workDone}`, action_required: "0", active: 1 });
    refs.push(`note:${noteUuid}`);
    const check = await getRecord("job", ctx.jobUuid);
    await notifyAdmins({ title: `Job ${ctx.jobNumber} completed`, body: `${ctx.actor.name} completed job ${ctx.jobNumber} in the app. Ready for invoicing in ServiceM8.`, url: "/admin" }, "tech-complete").catch(() => undefined);
    return { ok: true, kind: "complete", mode: ctx.mode, refs, status: asText(check?.status) || "Completed" };
  });
}

// ---------- reads for the phone ----------

export async function jobState(session: Session, jobUuid: string, actAs?: unknown): Promise<Rec> {
  const settings = await tech("getSettings");
  const job = await getRecord("job", jobUuid);
  if (!job) throw Object.assign(new Error("Job not found."), { status: 404 });
  const jobNumber = asText(job.generated_job_id);
  let actor: Actor | null = null;
  let linkError = "";
  try {
    actor = actorFor(session, actAs);
  } catch (e) {
    linkError = (e as Error).message;
  }
  let elsewhere: { jobUuid: string; jobNumber: string; startAt: string }[] = [];
  if (actor) elsewhere = (await syncFromSm8(actor, settings).catch(() => ({ elsewhere: [] as typeof elsewhere }))).elsewhere;
  const open = actor ? await tech("openCheckins", actor.id) : [];
  const mineHere = actor ? await tech("recentCheckins", { jobUuid, staffId: actor.id, limit: 10 }) : [];
  const materials = await jobMaterials(jobUuid).catch(() => []);
  return {
    modes: modesFor(settings, jobNumber),
    linked: !!actor,
    linkError,
    actor: actor ? { id: actor.id, name: actor.name } : null,
    job: { uuid: jobUuid, jobNumber, status: asText(job.status), workDone: asText(job.work_done_description), lat: Number(job.lat) || null, lng: Number(job.lng) || null, address: asText(job.job_address) },
    open: open.map((c) => ({ activityUuid: c.activityUuid, clientId: c.clientId, jobUuid: c.jobUuid, jobNumber: c.jobNumber, startAt: c.startAt, fromServiceM8: c.clientId.startsWith("sm8:") })),
    elsewhere,
    sms: { canSend: !!readEnv("SERVICEM8_ACCESS_TOKEN") || serviceMode() === "mock" },
    history: mineHere.map((c) => ({ startAt: c.startAt, endAt: c.endAt, closedBy: c.closedBy })),
    materials: materials.map((m) => ({ name: m.name, qty: m.qty })),
  };
}

export async function myOpen(session: Session): Promise<Rec> {
  const acc = accountById(session.staffId);
  if (!acc) return { open: [] };
  if (acc.sm8Uuid) await syncFromSm8({ id: acc.id, name: acc.name, sm8Uuid: acc.sm8Uuid }, await tech("getSettings")).catch(() => undefined);
  return { open: (await tech("openCheckins", acc.id)).map((c) => ({ activityUuid: c.activityUuid, clientId: c.clientId, jobUuid: c.jobUuid, jobNumber: c.jobNumber, startAt: c.startAt })) };
}

// ---------- forgotten check-out reminders (cron) ----------

export async function runCheckoutReminders(now = new Date()): Promise<{ due: number; sent: number; closedInSm8: number }> {
  // Pick up check-ins made in the ServiceM8 app too (enabled jobs only), so a forgotten one gets the same pushes.
  try {
    const settings = await tech("getSettings");
    for (const a of accounts()) if (a.sm8Uuid) await syncFromSm8({ id: a.id, name: a.name, sm8Uuid: a.sm8Uuid }, settings, now);
  } catch {
    /* ServiceM8 unreachable: remind from what we have */
  }
  const due = await tech("dueReminders", now.toISOString());
  let sent = 0;
  let closedInSm8 = 0;
  for (const c of due) {
    // If the office / ServiceM8 app already closed it, stop reminding (never close it ourselves).
    try {
      const rec = serviceMode() === "mock" ? { end_date: OPEN_END } : await getRecord("jobactivity", c.activityUuid);
      const end = rec ? fromSm8Time(rec.end_date) : null;
      if (!rec || end) {
        await tech("closeCheckin", c.activityUuid, end || now.toISOString(), rec ? "servicem8" : "missing");
        closedInSm8++;
        continue;
      }
    } catch {
      /* can't read ServiceM8 right now: still remind */
    }
    const since = sm8Time(c.startAt).slice(11, 16);
    await notifyStaff([c.staffId], { title: "Still checked in?", body: `You're still checked in at job ${c.jobNumber} since ${since}. Tap to check out.`, url: `/jobs/${c.jobUuid}?checkout=1`, tag: `checkout-${c.activityUuid}` }, "tech-checkout-reminder").catch(() => undefined);
    await tech("markReminded", c.activityUuid, now.toISOString());
    sent++;
  }
  return { due: due.length, sent, closedInSm8 };
}

// ---------- on my way (ServiceM8 SMS to the job contact) ----------

/**
 * Build the on-my-way SMS exactly as it would be sent. Never sends. The phone shows this on a confirm sheet; the send
 * must echo the same text back, so what the tech confirmed is what goes out.
 */
export async function onMyWayPreview(session: Session, b: Rec): Promise<Rec> {
  const ctx = await context(session, b.jobUuid, "onmyway", b.actAs);
  const eta = Number(b.eta);
  if (!ETA_CHOICES.includes(eta as (typeof ETA_CHOICES)[number])) throw new ValidationError({ eta: "Pick an ETA." });
  const contact = await jobContactMobile(ctx.jobUuid);
  const to = auMobile(contact?.mobile);
  const blocked = smsBlocked(to);
  const setup = await smsSetup();
  const { text, template } = onMyWayText({ first: contact?.first || "", tech: ctx.actor.name, vendor: setup.vendor, eta, templates: setup.templates });
  const canSend = !!readEnv("SERVICEM8_ACCESS_TOKEN") || ctx.mode === "mock";
  const recent = (await tech("listLog", { jobUuid: ctx.jobUuid, limit: 30 })).find((l) => l.kind === "onmyway" && l.ok && l.detail.startsWith("sms:sent") && Date.now() - Date.parse(l.at) < 30 * 60_000);
  return { jobNumber: ctx.jobNumber, eta, to: to ? maskMobile(to) : "", contactName: contact?.name || "", message: text, template, chars: text.length, blocked, dryRun: !canSend, dryRunReason: canSend ? "" : "ServiceM8 only lets an OAuth app with the publish_sms permission send SMS. This app uses an API key, so this would be a dry run (nothing sent).", sentRecently: recent ? recent.at : null };
}

/** Tech-confirmed on-my-way SMS via ServiceM8 (appears in the job diary). Only ever from an explicit confirm on the phone. */
export async function onMyWay(session: Session, b: Rec): Promise<TechResult> {
  if (b.confirmed !== true) throw new ValidationError({ confirmed: "Confirm on the phone first." });
  const clientId = cleanClientId(b.clientId);
  const ctx = await context(session, b.jobUuid, "onmyway", b.actAs);
  return once(clientId, "onmyway", ctx, async () => {
    const p = await onMyWayPreview(session, b);
    if (p.blocked) return { ok: false, kind: "onmyway", mode: ctx.mode, refs: [], conflict: String(p.blocked) };
    if (typeof b.message !== "string" || b.message !== p.message) return { ok: false, kind: "onmyway", mode: ctx.mode, refs: [], conflict: "The message changed since you checked it. Open it again." };
    if (p.sentRecently && b.again !== true) return { ok: false, kind: "onmyway", mode: ctx.mode, refs: [], conflict: `An on-my-way SMS already went to this customer at ${sm8Time(String(p.sentRecently)).slice(11, 16)}. Send again?`, sentRecently: p.sentRecently };
    const contact = await jobContactMobile(ctx.jobUuid);
    const to = auMobile(contact?.mobile);
    if (smsBlocked(to) || !to) return { ok: false, kind: "onmyway", mode: ctx.mode, refs: [], conflict: smsBlocked(to) };
    const r = await sendSm8Sms(to, String(p.message), ctx.jobUuid);
    if (r.sent) return { ok: true, kind: "onmyway", mode: ctx.mode, refs: [`sms:sent:${maskMobile(to)}`], sent: true, to: maskMobile(to), eta: p.eta };
    // Dry run (no ServiceM8 SMS permission). On a test-list job, leave a clear diary note so the office can see what would have gone.
    const refs = [`sms:dry-run:${maskMobile(to)}`];
    if (ctx.settings.allowJobs.includes(ctx.jobNumber)) {
      const noteUuid = recordUuid("omw-dry-run", clientId);
      await createRecord("note", noteUuid, { related_object: "job", related_object_uuid: ctx.jobUuid, note: `${label(ctx.actor)}: On-my-way SMS DRY RUN - NOT SENT (ServiceM8 SMS needs OAuth publish_sms). Would have sent to ${maskMobile(to)}: "${p.message}"`, action_required: "0", active: 1 });
      refs.push(`note:${noteUuid}`);
    }
    return { ok: true, kind: "onmyway", mode: ctx.mode, refs, sent: false, dryRun: true, reason: r.reason, to: maskMobile(to), eta: p.eta };
  });
}
