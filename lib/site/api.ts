import { slimContentFile } from "./guides";
import { accountById, accounts, OFFICE } from "@/lib/accounts";
import type { Session } from "@/lib/auth";
import { hb } from "@/lib/handbook/store";
import { renderVariation, variationNote, type Pic } from "@/lib/pdf/variation";
import { adminIds, appOrigin, notifyAdmins, notifyStaff } from "@/lib/push/notify";
import { getJob } from "@/lib/servicem8/client";
import { st } from "@/lib/stock/store";
import { ValidationError } from "@/lib/timesheets/types";
import { buildBrief, type Brief } from "./brief";
import { readMeterPhoto } from "./prelim";
import { askFaultAi, readScreen, resetGuidesCache, threadNote, warrantyPrefill } from "./fault-ai";
import { myJobs } from "./myjobs";
import { site } from "./store";
import type { StuckThread, Variation } from "./types";
import { writeBack } from "./writeback";

/**
 * On-site tools API. Techs: their jobs' briefs, variations and approvals they raise, their stuck threads, find a part.
 * Office (admin role / APP_PIN): variation prices, write-back setting, every thread, replies, handbook FAQ.
 * ServiceM8 writes only go through writeBack() (dry run unless the Office setting is on).
 */
type Body = Record<string, unknown>;
const isAdmin = (s: Session) => s.role === "admin";
const actor = (s: Session) => ({ id: s.staffId, name: s.name });
const forbid = () => Object.assign(new Error("Office only."), { status: 403 });
const AI = { id: "ai", name: "Fault-finding AI" };

const briefCache = new Map<string, { at: number; brief: Brief }>();
async function briefFor(jobUuid: string): Promise<Brief | null> {
  const hit = briefCache.get(jobUuid);
  if (hit && Date.now() - hit.at < 120_000) return hit.brief;
  const brief = await buildBrief(jobUuid).catch(() => null);
  if (brief) briefCache.set(jobUuid, { at: Date.now(), brief });
  return brief;
}

async function pic(id: string | null | undefined): Promise<Pic | null> {
  if (!id) return null;
  return (await st("getPhoto", id)) || null;
}

function decode(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function savePhoto(p: unknown, who: string): Promise<string> {
  const x = p as { mime?: string; base64?: string } | null;
  if (!x?.base64) throw new ValidationError({ photo: "Missing photo." });
  return (await st("putPhoto", { mime: String(x.mime || "image/jpeg"), base64: String(x.base64) }, who)).id;
}

function canSee(s: Session, t: { staffId?: string; createdBy?: string }): boolean {
  return isAdmin(s) || t.staffId === s.staffId || t.createdBy === s.staffId;
}

/** Variation as the customer (approve link) may see it: no staff ids, no write-back details. */
export function publicVariation(v: Variation) {
  return {
    id: v.id, kind: v.kind, jobNumber: v.jobNumber, address: v.address, customer: v.customer, status: v.status, lines: v.lines, reason: v.reason,
    photoIds: v.photoIds, layout: v.layout, createdByName: v.createdByName, createdAt: v.createdAt, signedAt: v.signedAt, signerName: v.signerName, signedVia: v.signedVia,
  };
}

export async function variationPdf(v: Variation): Promise<Uint8Array> {
  const photos = (await Promise.all(v.photoIds.map((id) => pic(id)))).filter(Boolean) as Pic[];
  return renderVariation(v, { photos, markup: await pic(v.layout?.markupPhotoId), signature: await pic(v.signaturePhotoId) });
}

/** After signing: signed PDF (+ marked-up layout and photos) + note (+ priced line items) onto the ServiceM8 job. */
export async function writeBackVariation(v: Variation): Promise<Variation> {
  const pdf = await variationPdf(v);
  const stamp = (v.signedAt || v.createdAt).slice(0, 10);
  const label = v.kind === "layout" ? "Layout-approval" : "Variation";
  const attachments = [{ name: `${label}-${v.jobNumber}-${stamp}-${v.id.slice(-6)}.pdf`, contentType: "application/pdf", bytes: pdf }];
  const markup = await pic(v.layout?.markupPhotoId);
  if (markup) attachments.push({ name: `${label}-${v.jobNumber}-markup-${v.id.slice(-6)}.jpg`, contentType: markup.mime, bytes: decode(markup.base64) });
  let n = 0;
  for (const id of v.photoIds.slice(0, 6)) {
    const p = await pic(id);
    if (p) attachments.push({ name: `${label}-${v.jobNumber}-photo${++n}-${v.id.slice(-6)}.jpg`, contentType: p.mime, bytes: decode(p.base64) });
  }
  const result = await writeBack({
    jobUuid: v.jobUuid,
    jobNumber: v.jobNumber,
    note: variationNote(v),
    attachments,
    lineItems: v.kind === "variation" ? v.lines.filter((l) => l.price != null).map((l) => ({ name: `Variation: ${l.name}`, qty: l.qty, price: l.price })) : [],
  });
  const saved = await site("setVariationWriteback", v.id, result);
  if (!result.ok) await notifyAdmins({ title: "Variation not saved to ServiceM8", body: `Job ${v.jobNumber}: ${result.error || "write-back failed"}. Open Office → Job site.`, url: "/admin/site", tag: `wb-${v.id}` }, "site-writeback").catch(() => []);
  return saved;
}

async function threadPhotos(t: StuckThread): Promise<Map<string, Pic>> {
  const map = new Map<string, Pic>();
  const ids = [...new Set(t.messages.flatMap((m) => m.photoIds))].slice(-8);
  for (const id of ids) {
    const p = await pic(id);
    if (p) map.set(id, p);
  }
  return map;
}

/** Ask the AI for the next step and store its reply on the thread. */
async function aiTurn(t: StuckThread): Promise<StuckThread> {
  if (t.status !== "ai") return t;
  if (!(await site("claimAiTurn", t.id))) return site("getThread", t.id);
  const reply = await askFaultAi(t, await briefFor(t.jobUuid), await threadPhotos(t));
  const now = await site("getThread", t.id);
  if (now.messages[now.messages.length - 1]?.role !== "tech" && now.messages.length !== t.messages.length) return now;
  return site("addMessage", t.id, { text: reply.text, sources: reply.sources, refs: reply.refs, suggest: reply.suggest, fallback: reply.fallback }, AI, "ai");
}

async function escalate(t: StuckThread): Promise<StuckThread> {
  const next = await site("setOutcome", t.id, "escalated");
  const first = t.messages.find((m) => m.role === "tech");
  await notifyAdmins({ title: `Stuck on job ${t.jobNumber}`, body: `${t.staffName}: ${(first?.text || first?.transcript || "photos").slice(0, 120)}`, url: `/admin/site/stuck/${t.id}`, tag: `stuck-${t.id}` }, "site-stuck").catch(() => []);
  return next;
}

export async function staffGet(s: Session, op: string, q: URLSearchParams): Promise<unknown> {
  switch (op) {
    case "brief": {
      const id = String(q.get("job") || "");
      const brief = await buildBrief(id);
      if (!brief) throw Object.assign(new Error("Job not found."), { status: 404 });
      briefCache.set(id, { at: Date.now(), brief });
      const set = await site("getSettings");
      return { brief, exportPolicy: set.exportLimitText, officePhone: set.officePhone };
    }
    case "my-jobs": {
      // ONLY active scheduled ServiceM8 activities for this person, today + 7 days. Never other jobs as a fallback.
      // Office logins (admin role) may look at one staff member's scheduled jobs with ?for=<staffId>.
      const shared = s.staffId === OFFICE.id;
      const office = s.role === "admin";
      const forId = office ? String(q.get("for") || "") : "";
      const target = forId && forId !== s.staffId ? accountById(forId) : undefined;
      if (forId && forId !== s.staffId && !target) throw Object.assign(new Error("Unknown staff member."), { status: 404 });
      const r = await myJobs(target ? target.id : s.staffId);
      return {
        ...r,
        staffId: s.staffId,
        shared,
        ...(target ? { viewingFor: { id: target.id, name: target.name } } : {}),
        ...(office ? { staff: accounts().filter((a) => a.sm8Uuid).map((a) => ({ id: a.id, name: a.name, self: a.id === s.staffId })) } : {}),
      };
    }
    case "var-items":
      return { items: await site("listVarItems") };
    case "job": {
      const jobUuid = String(q.get("job") || "");
      const vars = (await site("listVariations", { jobUuid })).filter((v) => canSee(s, v) || true);
      const threads = (await site("listThreads", { jobUuid })).filter((t) => canSee(s, t));
      return { variations: vars, threads };
    }
    case "variation": {
      const v = await site("getVariation", String(q.get("id")));
      return { variation: v, link: v.token && v.status === "awaiting" ? `${appOrigin()}/approve/${v.token}` : null };
    }
    case "thread": {
      const t = await site("getThread", String(q.get("id")));
      if (!canSee(s, t)) throw Object.assign(new Error("Not your thread."), { status: 403 });
      return { thread: t };
    }
    case "threads":
      return { threads: await site("listThreads", isAdmin(s) && q.get("all") ? {} : { staffId: s.staffId, limit: 30 }) };
    case "content": {
      const set = await site("getSettings");
      return { files: (await site("getContent")).map((f) => slimContentFile({ name: f.name, body: f.body })), settings: { noShowWaitMin: set.noShowWaitMin, exportLimitText: set.exportLimitText, officePhone: set.officePhone } };
    }
    case "awaiting": {
      const vars = await site("listVariations", { status: "awaiting", limit: 200 });
      return { variations: vars.filter((v) => isAdmin(s) || v.createdBy === s.staffId) };
    }
    case "find": {
      const rows = await st("whereIs", String(q.get("q") || ""), 12);
      return { items: rows.map((r) => ({ ...r, places: r.places.map((p) => ({ ...p, driver: p.staffId ? accountById(p.staffId)?.name || "" : "" })) })) };
    }
    case "home": {
      const mine = await site("listThreads", isAdmin(s) ? { limit: 200 } : { staffId: s.staffId, limit: 50 });
      const vars = await site("listVariations", { status: "awaiting", limit: 200 });
      const own = await st("vanFor", s.staffId).catch(() => null);
      const restockOpen = await st("reminderCount", isAdmin(s) ? null : own ? [own.id] : []).catch(() => 0);
      return {
        restockOpen,
        awaiting: vars.filter((v) => isAdmin(s) || v.createdBy === s.staffId).length,
        stuckReplies: mine.filter((t) => t.staffId === s.staffId && t.status === "answered").length,
        officeOpen: isAdmin(s) ? mine.filter((t) => t.status === "open").length : 0,
        faqSuggested: isAdmin(s) ? mine.filter((t) => t.faqSuggested && !t.handbook).length : 0,
      };
    }
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

export async function staffPost(s: Session, op: string, b: Body): Promise<unknown> {
  switch (op) {
    case "photo":
      return { id: await savePhoto(b.photo, s.staffId) };
    case "meter-read": {
      const x = b.photo as { mime?: string; base64?: string } | null;
      if (!x?.base64 || !/^image\/(jpeg|png|webp)$/.test(String(x.mime || "image/jpeg")) || x.base64.length > 6_000_000) throw new ValidationError({ photo: "Take a photo of the meter (JPEG/PNG)." });
      return readMeterPhoto({ mime: String(x.mime || "image/jpeg"), base64: x.base64 });
    }
    case "meter-confirm": {
      // Stored in the app. A note to ServiceM8 goes only through writeBack() (dry run unless the office switch is on for this job).
      const jobUuid = String(b.jobUuid || "");
      if (!jobUuid) throw new ValidationError({ jobUuid: "Which job?" });
      const photoId = b.photoId ? String(b.photoId) : Array.isArray(b.photoIds) && b.photoIds[0] ? String(b.photoIds[0]) : b.photo ? await savePhoto(b.photo, s.staffId) : null;
      const pre = await site("getMeterConfirm", jobUuid);
      const saved = await site("saveMeterConfirm", jobUuid, { meter: String(b.meter || ""), nmi: String(b.nmi || ""), photoId, clientId: b.clientId as string }, s.staffId);
      if (pre && JSON.stringify(pre) === JSON.stringify(saved)) return { confirm: saved, duplicate: true };
      const when = new Date(String(saved.at)).toLocaleString("en-AU", { timeZone: "Australia/Perth" });
      const result = await writeBack({ jobUuid, jobNumber: String(b.jobNumber || ""), note: `METER CONFIRMED ON SITE (Infinity app)\nMeter number: ${saved.meter}${saved.nmi ? `\nNMI: ${saved.nmi}` : ""}\nBy: ${s.name}, ${when}${photoId ? "\nPhoto of the meter saved in the app." : ""}` });
      await site("logWriteback", jobUuid, "meter", jobUuid, result).catch(() => undefined);
      briefCache.delete(jobUuid);
      return { confirm: { ...saved, writeback: result.mode }, writeback: result.mode };
    }
    case "fault-read": {
      const x = b.photo as { mime?: string; base64?: string } | null;
      if (!x?.base64 || !/^image\/(jpeg|png|webp)$/.test(String(x.mime || "image/jpeg")) || x.base64.length > 6_000_000) throw new ValidationError({ photo: "Take a photo of the screen (JPEG/PNG)." });
      return { read: await readScreen({ mime: String(x.mime || "image/jpeg"), base64: x.base64 }, String(b.hint || "")) };
    }
    case "variation-create": {
      const v = await site("createVariation", {
        kind: b.kind === "layout" ? "layout" : "variation", jobUuid: String(b.jobUuid || ""), jobNumber: String(b.jobNumber || ""), address: String(b.address || ""), customer: String(b.customer || ""),
        lines: Array.isArray(b.lines) ? (b.lines as { itemId: string; qty: number }[]) : [], reason: String(b.reason || ""), photoIds: Array.isArray(b.photoIds) ? (b.photoIds as string[]) : [],
        layout: (b.layout as Variation["layout"]) || null, clientId: b.clientId as string,
      }, actor(s));
      return { variation: v };
    }
    case "variation-sign": {
      const v0 = await site("getVariation", String(b.id));
      if (!canSee(s, v0)) throw forbid();
      const sigId = b.signaturePhotoId ? String(b.signaturePhotoId) : await savePhoto(b.signature, s.staffId);
      let v = await site("sign", v0.id, { signerName: String(b.signerName || ""), signaturePhotoId: sigId, via: "phone" });
      if (!v.writeback) v = await writeBackVariation(v);
      return { variation: v };
    }
    case "variation-link": {
      const v = await site("getVariation", String(b.id));
      if (!canSee(s, v)) throw forbid();
      const link = await site("shareLink", v.id);
      return { url: `${appOrigin()}/approve/${link.token}`, expires: link.expires };
    }
    case "variation-cancel": {
      const v = await site("getVariation", String(b.id));
      if (!canSee(s, v)) throw forbid();
      return { variation: await site("cancelVariation", v.id) };
    }
    case "stuck-start": {
      const t = await site("createThread", { jobUuid: String(b.jobUuid || ""), jobNumber: String(b.jobNumber || ""), address: String(b.address || ""), text: b.text as string, transcript: b.transcript as string, photoIds: b.photoIds as string[], clientId: b.clientId as string, escalate: b.escalate === true }, actor(s));
      if (t.status === "open" && t.messages.length === 1) return { thread: await escalate(t) };
      // A replayed (already answered) start returns the stored thread.
      if (t.messages.some((m) => m.role === "ai")) return { thread: await site("getThread", t.id) };
      return { thread: await aiTurn(t) };
    }
    case "stuck-say": {
      const t0 = await site("getThread", String(b.id));
      if (!canSee(s, t0)) throw forbid();
      const before = t0.messages.length;
      const t = await site("addMessage", t0.id, { text: b.text as string, transcript: b.transcript as string, photoIds: b.photoIds as string[], clientId: b.clientId as string }, actor(s), "tech");
      if (t.messages.length === before) return { thread: t };
      if (t.status === "ai") return { thread: await aiTurn(t) };
      if (t.status === "open") await notifyAdmins({ title: `Job ${t.jobNumber}: ${s.name} replied`, body: String(b.text || b.transcript || "photo").slice(0, 120), url: `/admin/site/stuck/${t.id}`, tag: `stuck-${t.id}` }, "site-stuck").catch(() => []);
      return { thread: t };
    }
    case "stuck-ai": {
      const t = await site("getThread", String(b.id));
      if (!canSee(s, t)) throw forbid();
      const last = t.messages[t.messages.length - 1];
      return { thread: last?.role === "tech" ? await aiTurn(t) : t };
    }
    case "stuck-outcome": {
      const t = await site("getThread", String(b.id));
      if (!canSee(s, t)) throw forbid();
      const outcome = String(b.outcome);
      if (outcome === "escalate") return { thread: await escalate(t) };
      if (outcome === "called") return { thread: await site("setOutcome", t.id, "called") };
      if (outcome === "warranty") {
        const prefill = await warrantyPrefill(t, await briefFor(t.jobUuid));
        return { thread: await site("setOutcome", t.id, "warranty"), prefill };
      }
      if (outcome === "fixed") {
        const fix = String(b.fix || "").trim();
        if (fix.length < 3) throw new ValidationError({ fix: "Say what fixed it (a few words)." });
        let next = await site("setOutcome", t.id, "fixed", fix);
        const result = await writeBack({ jobUuid: next.jobUuid, jobNumber: next.jobNumber, note: threadNote(next, "FAULT FOUND AND FIXED (I'm stuck assistant)") });
        next = await site("addThreadWriteback", next.id, result);
        return { thread: next };
      }
      throw new ValidationError({ outcome: "Unknown outcome." });
    }
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

// ---------- office ----------
const FAQ_SLUG = "faq-from-site";

export async function addToHandbook(t: StuckThread, question: string, answer: string, actorName: string): Promise<void> {
  const cur = await hb("get", FAQ_SLUG, true);
  const head = "# Site FAQ (from I'm stuck)\n\nAnswers the office approved from installers' questions.\n";
  const entry = `\n## ${question.replace(/\s+/g, " ").trim().slice(0, 160)}\n\n${answer.trim()}\n\n_Job ${t.jobNumber}, ${t.createdAt.slice(0, 10)}, approved by ${actorName}._\n`;
  const md = (cur?.md || head) + entry;
  await hb("put", [{ slug: FAQ_SLUG, title: "Site FAQ (from I'm stuck)", md, adminOnly: false, order: 90 }], actorName, false);
}

export async function adminGet(s: Session, op: string, q: URLSearchParams): Promise<unknown> {
  if (!isAdmin(s)) throw forbid();
  switch (op) {
    case "overview":
      return {
        settings: await site("getSettings"),
        items: await site("listVarItems", true),
        threads: await site("listThreads", { limit: 100 }),
        variations: await site("listVariations", { limit: 60 }),
        outbox: await site("listOutbox", 40),
        content: (await site("getContent")).map((f) => ({ name: f.name, updatedAt: f.updatedAt, bytes: f.body.length })),
      };
    case "thread":
      return { thread: await site("getThread", String(q.get("id"))) };
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

export async function adminPost(s: Session, op: string, b: Body): Promise<unknown> {
  if (!isAdmin(s)) throw forbid();
  switch (op) {
    case "settings":
      resetGuidesCache();
      return { settings: await site("saveSettings", { liveWriteback: b.liveWriteback as boolean, liveJobs: b.liveJobs as string[], lineItems: b.lineItems as boolean, noShowWaitMin: b.noShowWaitMin as number, exportLimitText: b.exportLimitText as string, officePhone: b.officePhone as string }) };
    case "var-item":
      return { item: await site("saveVarItem", b as never) };
    case "content":
      resetGuidesCache();
      return site("putContent", b.files as { name: string; body: string }[], b.replace === true);
    case "stuck-reply": {
      const t0 = await site("getThread", String(b.id));
      const t = await site("addMessage", t0.id, { text: b.text as string, photoIds: b.photoIds as string[], clientId: b.clientId as string }, actor(s), "office");
      await notifyStaff([t.staffId], { title: `Office answered: job ${t.jobNumber}`, body: String(b.text || "").slice(0, 140), url: `/jobs/${t.jobUuid}/stuck?t=${t.id}`, tag: `stuck-${t.id}` }, "site-stuck-reply").catch(() => []);
      const result = await writeBack({ jobUuid: t.jobUuid, jobNumber: t.jobNumber, note: threadNote(t, "I'M STUCK: office answer") });
      return { thread: await site("addThreadWriteback", t.id, result) };
    }
    case "stuck-close":
      return { thread: await site("setThreadStatus", String(b.id), "closed") };
    case "stuck-handbook": {
      const t = await site("getThread", String(b.id));
      const on = b.on !== false;
      if (on) {
        const question = String(b.question || t.messages.find((m) => m.role === "tech")?.text || t.messages.find((m) => m.role === "tech")?.transcript || "").trim();
        const answer = String(b.answer || t.fix || [...t.messages].reverse().find((m) => m.role === "office")?.text || "").trim();
        if (question.length < 5 || answer.length < 5) throw new ValidationError({ answer: "Write the question and the answer to save as an FAQ." });
        await addToHandbook(t, question, answer, s.name);
      }
      return { thread: await site("setThreadHandbook", t.id, on) };
    }
  }
  throw Object.assign(new Error("Unknown request."), { status: 400 });
}

export { adminIds };
