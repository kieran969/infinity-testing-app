"use client";

import { useEffect, useState } from "react";
import { kvGet, kvSet } from "./db";
import { outboxCount } from "./outbox";
import { freshMyJobs, MY_JOBS_RULE, type MyJobsPayload } from "@/lib/site/myjobs-rule";
import type { RawPhoto } from "./stock";

/**
 * On-site tools on the phone: one offline queue for variations / layout approvals (with signatures and photos)
 * and "I'm stuck" messages, the offline download (job briefs, attachments, handbook, guides, stock), and the
 * pending-sync count across every queue in the app. Every queued item carries a clientId so a replay never
 * creates a duplicate on the server.
 */
export type QueuedSite = {
  clientId: string;
  at: string;
  label: string;
  op: "variation" | "stuck-start" | "stuck-say" | "meter-confirm";
  /** Server body without photos; photos are uploaded first and their ids filled in. */
  body: Record<string, unknown>;
  photos?: RawPhoto[];
  markup?: RawPhoto | null;
  /** On-device signature taken offline: signed after the variation is created. */
  sign?: { signerName: string; signature: RawPhoto } | null;
  /** Local id used by the job screen until the server id is known. */
  localId?: string;
};

const KEY = "site-queue";
export const newClientId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
export const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

export async function siteQueue(): Promise<QueuedSite[]> {
  return (await kvGet<QueuedSite[]>(KEY)) || [];
}

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: Record<string, unknown> & { error?: string; issues?: Record<string, string> } }> {
  const res = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  return { ok: res.ok, status: res.status, data };
}

async function upload(p: RawPhoto): Promise<string> {
  const r = await post({ op: "photo", photo: p });
  if (!r.ok) throw Object.assign(new Error(r.data.error || "Photo upload failed."), { status: r.status });
  return String(r.data.id);
}

/** Send one queued item. Throws {status} on failure (4xx = drop with an error, else keep). */
async function sendItem(item: QueuedSite): Promise<Record<string, unknown>> {
  const photoIds = [...((item.body.photoIds as string[]) || [])];
  for (const p of item.photos || []) photoIds.push(await upload(p));
  if (item.op === "variation" && item.body.reSign && item.sign) {
    const s = await post({ op: "variation-sign", id: item.body.reSign, signerName: item.sign.signerName, signature: item.sign.signature });
    if (!s.ok) throw Object.assign(new Error(s.data.error || "Could not save the signature."), { status: s.status });
    return { variation: s.data.variation };
  }
  if (item.op === "variation") {
    const body: Record<string, unknown> = { ...item.body, op: "variation-create", clientId: item.clientId, photoIds };
    if (item.markup) body.layout = { ...((item.body.layout as object) || {}), markupPhotoId: await upload(item.markup) };
    const r = await post(body);
    if (!r.ok) throw Object.assign(new Error(r.data.error || Object.values(r.data.issues || {})[0] || "Could not save."), { status: r.status });
    let v = r.data.variation as { id: string; status: string };
    if (item.sign && v.status === "awaiting") {
      const s = await post({ op: "variation-sign", id: v.id, signerName: item.sign.signerName, signature: item.sign.signature });
      if (!s.ok) throw Object.assign(new Error(s.data.error || "Could not save the signature."), { status: s.status });
      v = s.data.variation as typeof v;
    }
    return { variation: v };
  }
  const r = await post({ ...item.body, op: item.op, clientId: item.clientId, photoIds });
  if (!r.ok) throw Object.assign(new Error(r.data.error || Object.values(r.data.issues || {})[0] || "Could not send."), { status: r.status });
  return r.data;
}

/** Send now when there's signal; otherwise (or on a network error) queue it. */
export async function sendSite(item: Omit<QueuedSite, "clientId" | "at"> & { clientId?: string }): Promise<{ ok: boolean; queued?: boolean; error?: string; data?: Record<string, unknown> }> {
  const full: QueuedSite = { clientId: item.clientId || newClientId(), at: new Date().toISOString(), ...item };
  const queue = async () => {
    await kvSet(KEY, [...(await siteQueue()), full]);
    notifyPending();
    return { ok: true, queued: true };
  };
  if (!isOnline()) return queue();
  try {
    return { ok: true, data: await sendItem(full) };
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) return { ok: false, error: (error as Error).message };
    return queue();
  }
}

let flushing = false;
export async function flushSiteQueue(): Promise<number> {
  if (flushing || !isOnline()) return 0;
  flushing = true;
  let sent = 0;
  try {
    const items = await siteQueue();
    const remain: QueuedSite[] = [];
    const failed: (QueuedSite & { error: string })[] = [];
    for (const item of items) {
      try {
        const data = await sendItem(item);
        sent++;
        if (item.localId) await kvSet(`site-sent:${item.localId}`, data);
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) failed.push({ ...item, error: (error as Error).message });
        else remain.push(item);
      }
    }
    await kvSet(KEY, remain);
    if (failed.length) await kvSet("site-failed", [...((await kvGet<unknown[]>("site-failed")) || []), ...failed].slice(-20));
  } finally {
    flushing = false;
    notifyPending();
  }
  return sent;
}

/** Everything waiting to sync on this phone: forms (Take 5, test sheets, warranty), timesheets, stock, on-site tools, tech outbox. */
export async function pendingCount(): Promise<{ total: number; parts: Record<string, number> }> {
  const len = async (k: string) => ((await kvGet<unknown[]>(k)) || []).length;
  const parts = { forms: await len("upload-queue"), time: await len("time-queue"), stock: await len("stock-queue"), site: await len(KEY), tech: await outboxCount() };
  return { total: Object.values(parts).reduce((a, b) => a + b, 0), parts };
}

const listeners = new Set<() => void>();
export function notifyPending(): void {
  for (const l of listeners) l();
}

export function useOnline(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const up = () => setOn(isOnline());
    up();
    window.addEventListener("online", up);
    window.addEventListener("offline", up);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", up);
    };
  }, []);
  return on;
}

export function usePending(): { total: number; parts: Record<string, number> } {
  const [p, setP] = useState({ total: 0, parts: {} as Record<string, number> });
  useEffect(() => {
    let alive = true;
    const load = () => pendingCount().then((x) => alive && setP(x)).catch(() => undefined);
    load();
    listeners.add(load);
    const t = setInterval(load, 4000);
    window.addEventListener("online", load);
    return () => {
      alive = false;
      listeners.delete(load);
      clearInterval(t);
      window.removeEventListener("online", load);
    };
  }, []);
  return p;
}

// ---------- offline download ----------
export type OfflineStatus = { at: string; rule?: string; linked?: boolean; jobs: { uuid: string; jobNumber: string; address: string; start?: string; day?: string; done?: boolean }[]; files: number; pages: number };

/** "My jobs" from the server (or the offline copy), validated: old-rule copies ignored, past days dropped. */
export type MyJobsView = { linked: boolean; jobs: NonNullable<MyJobsPayload["jobs"]>; error?: string; from?: string; to?: string; offline?: boolean; shared?: boolean; viewingFor?: MyJobsPayload["viewingFor"]; staff?: MyJobsPayload["staff"] };
export async function loadMyJobs(forStaff = ""): Promise<MyJobsView> {
  try {
    const r = await fetch(`/api/site?op=my-jobs${forStaff ? `&for=${encodeURIComponent(forStaff)}` : ""}`);
    if (r.status === 401) return { linked: true, jobs: [], error: "Signed out. Sign in again." };
    const d = freshMyJobs((await r.json().catch(() => null)) as MyJobsPayload | null);
    if (!r.ok || !d) return { linked: true, jobs: [], error: "Couldn't load your scheduled jobs. Check your signal and try again." };
    return { linked: d.linked !== false, jobs: d.jobs, error: d.error, from: d.from, to: d.to, offline: r.headers.get("x-offline-copy") === "1", shared: !!d.shared, viewingFor: d.viewingFor, staff: d.staff };
  } catch {
    return { linked: true, jobs: [], error: "Couldn't reach the server. Check your signal and try again." };
  }
}

async function warm(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { credentials: "same-origin" });
    return r.ok;
  } catch {
    return false;
  }
}

/** Fetch a page and the scripts/styles it references so the service worker keeps them for offline use. */
async function warmPage(path: string, seen: Set<string>): Promise<void> {
  if (seen.has(path)) return;
  seen.add(path);
  try {
    const r = await fetch(path, { credentials: "same-origin" });
    if (!r.ok) return;
    const html = await r.text();
    const refs = [...html.matchAll(/(?:src|href)="(\/(?:_next|assets|_vinext)[^"]+\.(?:js|css|mjs))"/g)].map((m) => m[1]);
    await Promise.all([...new Set(refs)].filter((u) => !seen.has(u)).map((u) => (seen.add(u), warm(u))));
  } catch {
    /* offline */
  }
}

/** Download today's and upcoming jobs (briefs + photos), the handbook, guides, stock and the app screens. */
export async function downloadForOffline(onProgress?: (msg: string) => void): Promise<OfflineStatus> {
  const say = (m: string) => onProgress?.(m);
  let files = 0;
  const seen = new Set<string>();
  say("Your jobs…");
  // Fresh from the server (never the old cached copy), scheduled-to-me only, today + upcoming.
  const raw = (await fetch("/api/site?op=my-jobs", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as MyJobsPayload | null;
  const mine = freshMyJobs(raw) || { jobs: [], linked: raw?.linked };
  for (const j of mine.jobs) {
    say(`Job ${j.jobNumber}…`);
    const b = (await fetch(`/api/site?op=brief&job=${encodeURIComponent(j.uuid)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { brief?: { attachments: { uuid: string; kind?: string }[]; design?: { pylon?: { snapshotUrl?: string } | null } } } | null;
    await warm(`/api/jobs/${j.uuid}`);
    await warm(`/api/tech?op=state&job=${encodeURIComponent(j.uuid)}`);
    // Documents tab: every PDF/document on the job (proposal, prelim, SLD, bills) plus the photos the brief skipped.
    const full = (await fetch(`/api/jobs/${j.uuid}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { attachments?: { uuid: string; kind?: string }[] } | null;
    const briefIds = new Set((b?.brief?.attachments || []).map((a) => a.uuid));
    for (const a of (full?.attachments || []).filter((x) => !briefIds.has(x.uuid)).slice(0, 60)) files += (await warm(`/api/jobs/${j.uuid}/attachment/${a.uuid}`)) ? 1 : 0;
    await warm(`/api/site?op=job&job=${encodeURIComponent(j.uuid)}`);
    for (const a of (b?.brief?.attachments || []).slice(0, 40)) {
      if (a.kind === "image" || a.kind === "pdf") files += (await warm(`/api/jobs/${j.uuid}/attachment/${a.uuid}`)) ? 1 : 0;
    }
    if (b?.brief?.design?.pylon?.snapshotUrl) await warm(`/api/site/pylon-image/${j.uuid}`);
    for (const p of ["", "/brief", "/stuck", "/variation", "/layout", "/complete"]) await warmPage(`/jobs/${j.uuid}${p}`, seen);
  }
  say("Handbook…");
  const hbk = (await fetch("/api/handbook").then((r) => (r.ok ? r.json() : { pages: [] })).catch(() => ({ pages: [] }))) as { pages: { slug: string }[] };
  for (const p of hbk.pages) await warm(`/api/handbook/${p.slug}`);
  say("Guides, stock and screens…");
  for (const u of ["/api/site?op=content", "/api/site?op=var-items", "/api/site?op=home", "/api/site?op=threads", "/api/stock?op=me", "/api/me", "/api/staff", "/api/tech?op=mine", "/api/tech?op=catalogue", "/api/tech?op=staff"]) await warm(u);
  const content = await fetch("/api/site?op=content").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (content) await kvSet("site-content", content);
  for (const p of ["/home", "/jobs", "/time", "/stock", "/stock/used", "/stock/count", "/stock/find", "/stock/reminders", "/stock/wholesaler", "/handbook", "/guides", "/guides/fault", "/guides/models", "/guides/commissioning", "/guides/stop-work", "/guides/support", "/offline"]) await warmPage(p, seen);
  for (const p of hbk.pages) await warmPage(`/handbook/${p.slug}`, seen);
  const status: OfflineStatus = { at: new Date().toISOString(), rule: MY_JOBS_RULE, linked: mine.linked !== false, jobs: mine.jobs.map((j) => ({ uuid: j.uuid, jobNumber: j.jobNumber, address: j.address, start: j.start, day: j.day, done: j.done })), files, pages: seen.size };
  await kvSet("offline-status", status);
  say("Done");
  return status;
}

/** The saved offline list, re-validated: a copy saved under an older "My jobs" rule is flagged stale; past days are dropped. */
export async function offlineStatus(): Promise<(OfflineStatus & { stale?: boolean }) | undefined> {
  const s = await kvGet<OfflineStatus>("offline-status");
  if (!s) return s;
  if (s.rule !== MY_JOBS_RULE) return { ...s, jobs: [], stale: true };
  const ok = freshMyJobs({ rule: s.rule, jobs: s.jobs });
  return { ...s, jobs: ok ? ok.jobs : [] };
}

/** Sign-out: forget this person's offline copies. */
export async function clearOffline(): Promise<void> {
  try {
    await caches.delete("infinity-data-v1");
  } catch {
    /* no caches */
  }
  await kvSet("offline-status", null);
  await kvSet("site-content", null);
}

/** Office field settings (no-show wait, export-limit wording) from the last guides download. */
export async function fieldSettings(): Promise<{ noShowWaitMin: number; exportLimitText: string; officePhone: string } | null> {
  const s = ((await kvGet<{ settings?: { noShowWaitMin: number; exportLimitText: string; officePhone?: string } }>("site-content")) || {}).settings;
  return s ? { ...s, officePhone: s.officePhone || "" } : null;
}

/** Guides content: live when online, the downloaded copy when not. */
export async function loadContent(): Promise<{ name: string; body: string }[]> {
  if (isOnline()) {
    try {
      const r = await fetch("/api/site?op=content");
      if (r.ok) {
        const data = (await r.json()) as { files: { name: string; body: string }[] };
        await kvSet("site-content", data);
        return data.files;
      }
    } catch {
      /* fall through */
    }
  }
  return ((await kvGet<{ files: { name: string; body: string }[] }>("site-content")) || { files: [] }).files;
}

export function shareOrSms(text: string, url: string, phone = ""): Promise<"shared" | "sms" | "copied"> {
  const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
  if (nav.share) return nav.share({ title: "Approve change", text, url }).then(() => "shared" as const);
  const digits = phone.replace(/[^\d+]/g, "");
  // Placeholder numbers are never prefilled.
  const to = digits && !/^(?:\+?61|0)4?0{8}$/.test(digits) ? digits : "";
  window.location.href = `sms:${to}?&body=${encodeURIComponent(`${text} ${url}`)}`;
  return Promise.resolve("sms" as const);
}
