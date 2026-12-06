"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./fetch";
import { kvGet, kvSet } from "./db";

/** Offline queue for stock actions (counts, used, restock confirm, stockouts, tool and van checks). */
export type RawPhoto = { mime: string; base64: string };
export type QueuedStock = { clientId: string; at: string; label: string; body: Record<string, unknown> & { op: string; photosRaw?: Record<string, RawPhoto> } };

const KEY = "stock-queue";
const ME = "stock-me";
export const newClientId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export async function stockQueue(): Promise<QueuedStock[]> {
  return (await kvGet<QueuedStock[]>(KEY)) || [];
}

/** Photos taken offline ride in the queue; they are uploaded first, then replaced by their ids. */
async function send(item: QueuedStock): Promise<Response> {
  const body: Record<string, unknown> = { ...item.body, clientId: item.clientId, at: item.at };
  const raw = item.body.photosRaw;
  if (raw) {
    const ids: Record<string, string> = {};
    for (const [k, p] of Object.entries(raw)) {
      const r = await fetch("/api/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "photo", ...p }) });
      if (!r.ok) return r;
      ids[k] = ((await r.json()) as { id: string }).id;
    }
    delete body.photosRaw;
    if (item.body.op === "van-check") body.photos = { ...((body.photos as object) || {}), ...ids };
    if (item.body.op === "tool-check") body.lines = (body.lines as { toolId: string; photoId?: string | null }[]).map((l) => ({ ...l, photoId: ids[l.toolId] || l.photoId || null }));
  }
  return fetch("/api/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** Send now, or queue when there's no signal. Returns { queued } or the server answer. */
export async function sendStock(label: string, body: QueuedStock["body"]): Promise<{ ok: boolean; queued?: boolean; status?: number; data?: Record<string, unknown> & { error?: string } }> {
  const item: QueuedStock = { clientId: newClientId(), at: new Date().toISOString(), label, body };
  const queue = async () => {
    await kvSet(KEY, [...(await stockQueue()), item]);
    return { ok: true, queued: true };
  };
  if (typeof navigator !== "undefined" && !navigator.onLine) return queue();
  try {
    const res = await send(item);
    const data = await res.json().catch(() => ({}));
    if (res.status >= 500 || res.status === 0) return queue();
    return { ok: res.ok, status: res.status, data };
  } catch {
    return queue();
  }
}

/** Called on start-up and when the phone comes back online. Rejected items (4xx) are dropped and kept for display. */
export async function flushStockQueue(): Promise<number> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
  const queue = await stockQueue();
  if (!queue.length) return 0;
  const remain: QueuedStock[] = [];
  const rejected: { label: string; error: string }[] = [];
  let sent = 0;
  for (const item of queue) {
    try {
      const res = await send(item);
      if (res.ok) sent++;
      else if (res.status >= 400 && res.status < 500 && res.status !== 401) rejected.push({ label: item.label, error: ((await res.json().catch(() => ({}))) as { error?: string }).error || "Rejected" });
      else remain.push(item);
    } catch {
      remain.push(item);
    }
  }
  await kvSet(KEY, remain);
  if (rejected.length) await kvSet("stock-rejected", [...((await kvGet<unknown[]>("stock-rejected")) || []), ...rejected].slice(-20));
  return sent;
}

/** The tech's van, cached on the phone so counting works with no signal. */
export function useMyVan<T>(location?: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [queued, setQueued] = useState(0);
  const load = useCallback(async () => {
    setQueued((await stockQueue()).length);
    const key = `${ME}:${location || ""}`;
    try {
      const r = await api<T>(`/api/stock?op=me${location ? `&location=${encodeURIComponent(location)}` : ""}`);
      if (r.ok) {
        setData(r.data);
        setOffline(false);
        setError("");
        await kvSet(key, r.data);
      } else if (r.status !== 401) setError(r.data.error || "Could not load your van.");
    } catch {
      const cached = await kvGet<T>(key);
      if (cached) setData(cached);
      setOffline(true);
    }
  }, [location]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, offline, queued, reload: load };
}

export type VanPar = { itemId: string; sku: string; description: string; unit: string; category: string; min: number; target: number; bin: string; suggested: boolean; qty: number | null; countedAt: string | null };
export type VanTool = { id: string; name: string; serial: string; category: string; photoId: string | null; status: string; lastCheckedAt: string | null; value?: number | null };
export type VanCheckRec = { id: string; month: string; at: string; signedName: string; photos: { left?: string; right?: string; rear?: string }; checklist: Record<string, string>; notes: string; fails: number };
export type MyVan = {
  admin: boolean;
  /** Office view list: every van and the workshop. */
  vans: { id: string; name: string; kind?: string; staffName?: string }[];
  /** The vehicle assigned to the signed-in person (server-side), or null for non-drivers. */
  ownVan?: { id: string; name: string } | null;
  van: { id: string; name: string; kind?: string; staffName: string } | null;
  /** Open/ordered restock reminders for this van or the workshop. */
  reminders?: { id: string; itemId: string; description: string; kind: "out" | "low"; status: "open" | "ordered" }[];
  pars: VanPar[];
  transfers: { id: string; fromId: string; createdAt: string; note: string; lines: { itemId: string; description: string; unit: string; qty: number }[] }[];
  pending: { id: string; jobNumber: string; name: string; description: string; itemId: string | null; qty: number; at: string }[];
  tools: VanTool[];
  due: { toolCheck: boolean; vanCheck: boolean; tools: number };
  lastCountAt: string | null;
  counts: { id: string; at: string; signedName: string; varianceQty: number; baseline: boolean; lines: { itemId: string; description: string; expected: number | null; counted: number; variance: number }[] }[];
  vanChecks: VanCheckRec[];
  checklist: { key: string; label: string }[];
  frequent: string[];
  tomorrow: { itemId: string; description: string; unit: string; need: number }[];
};

/** The job the tech last opened (for linking "used" to a job), kept for 12 hours. */
export function rememberJob(jobNumber: string): void {
  try {
    localStorage.setItem("stock-last-job", JSON.stringify({ jobNumber, at: Date.now() }));
  } catch {
    /* private mode */
  }
}
export function lastJob(): string {
  try {
    const v = JSON.parse(localStorage.getItem("stock-last-job") || "null") as { jobNumber: string; at: number } | null;
    return v && Date.now() - v.at < 12 * 3600_000 ? v.jobNumber : "";
  } catch {
    return "";
  }
}

/** Remembers the van an office user picked on the tech screens. */
export function useVanChoice(): [string, (v: string) => void] {
  const [v, setV] = useState("");
  useEffect(() => {
    setV(new URLSearchParams(window.location.search).get("van") || sessionStorage.getItem("stock-van") || "");
  }, []);
  return [v, (x: string) => {
    sessionStorage.setItem("stock-van", x);
    setV(x);
  }];
}

export const fmtWhen = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Perth", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "never";
