"use client";

import { useEffect, useState } from "react";
import { afterFailure, newClientId, nextBatch, type OutboxItem, type OutboxKind } from "@/lib/tech/outbox-logic";

/**
 * One offline queue for every tech action (check in/out, photos, notes, materials, complete). Items and photo blobs
 * live in IndexedDB ("infinity-outbox": items + blobs), never as base64 in the kv store. Sent in order per job,
 * idempotent by clientId (the server returns the first result for a replay), retried with backoff.
 */
const DB = "infinity-outbox";
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("items")) d.createObjectStore("items", { keyPath: "clientId" });
        if (!d.objectStoreNames.contains("blobs")) d.createObjectStore("blobs");
        if (!d.objectStoreNames.contains("done")) d.createObjectStore("done", { keyPath: "clientId" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbp = null;
        reject(req.error);
      };
    });
  }
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const req = fn(t.objectStore(store));
        let value: T | undefined;
        if (req) req.onsuccess = () => (value = req.result);
        t.oncomplete = () => resolve(value);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export async function outboxItems(): Promise<OutboxItem[]> {
  return ((await tx<OutboxItem[]>("items", "readonly", (s) => s.getAll())) || []).sort((a, b) => a.seq - b.seq);
}
export async function outboxBlob(clientId: string): Promise<Blob | undefined> {
  return tx<Blob>("blobs", "readonly", (s) => s.get(clientId));
}
/** What the server answered for items that went through (kept 2 days, for the job screen). */
export async function doneResults(): Promise<{ clientId: string; kind: OutboxKind; jobUuid: string; at: string; result: Record<string, unknown> }[]> {
  return (await tx<{ clientId: string; kind: OutboxKind; jobUuid: string; at: string; result: Record<string, unknown> }[]>("done", "readonly", (s) => s.getAll())) || [];
}

let seqBase = 0;
export async function enqueue(input: { kind: OutboxKind; jobUuid: string; jobNumber: string; label: string; body: Record<string, unknown>; blob?: Blob; clientId?: string }): Promise<OutboxItem> {
  const clientId = input.clientId || newClientId();
  const seq = Date.now() * 100 + (seqBase++ % 100);
  const item: OutboxItem = {
    clientId, seq, kind: input.kind, jobUuid: input.jobUuid, jobNumber: input.jobNumber, label: input.label, at: new Date().toISOString(),
    body: { ...input.body, clientId, jobUuid: input.jobUuid, at: (input.body.at as string) || new Date().toISOString() },
    hasBlob: !!input.blob, contentType: input.blob?.type, state: "waiting", attempts: 0, nextAt: 0,
  };
  if (input.blob) await tx("blobs", "readwrite", (s) => s.put(input.blob, clientId));
  await tx("items", "readwrite", (s) => s.put(item));
  changed();
  void flushOutbox();
  return item;
}

async function send(item: OutboxItem): Promise<{ status: number; data: Record<string, unknown> }> {
  let res: Response;
  if (item.kind === "photo") {
    const blob = await outboxBlob(item.clientId);
    if (!blob) return { status: 410, data: { error: "The photo file is missing on this phone." } };
    const form = new FormData();
    for (const [k, v] of Object.entries(item.body)) if (v != null && v !== "") form.set(k, String(v));
    form.set("file", blob, `${item.clientId}.${(blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg").replace("quicktime", "mov")}`);
    res = await fetch("/api/tech/photo", { method: "POST", body: form });
  } else {
    res = await fetch("/api/tech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...item.body, op: item.kind }) });
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

let flushing: Promise<number> | null = null;
export function flushOutbox(): Promise<number> {
  if (flushing) return flushing;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve(0);
  flushing = (async () => {
    let sent = 0;
    try {
      for (let round = 0; round < 200; round++) {
        const batch = nextBatch(await outboxItems(), Date.now());
        if (!batch.length) break;
        for (const item of batch) {
          try {
            const r = await send(item);
            if (r.status >= 200 && r.status < 300) {
              await tx("done", "readwrite", (s) => s.put({ clientId: item.clientId, kind: item.kind, jobUuid: item.jobUuid, at: new Date().toISOString(), result: r.data }));
              await tx("items", "readwrite", (s) => s.delete(item.clientId));
              if (item.hasBlob) await tx("blobs", "readwrite", (s) => s.delete(item.clientId));
              sent++;
            } else {
              await tx("items", "readwrite", (s) => s.put(afterFailure(item, r.status, String(r.data.error || `Failed (${r.status}).`), Date.now())));
            }
          } catch (e) {
            await tx("items", "readwrite", (s) => s.put(afterFailure(item, null, (e as Error).message || "No signal.", Date.now())));
          }
          changed();
        }
      }
      // Keep 2 days of results.
      const cutoff = Date.now() - 2 * 86400_000;
      for (const d of await doneResults()) if (Date.parse(d.at) < cutoff) await tx("done", "readwrite", (s) => s.delete(d.clientId));
    } finally {
      flushing = null;
      changed();
    }
    return sent;
  })();
  return flushing;
}

/** Retry a failed item now (e.g. after the office switched the job on), or throw it away. */
export async function retryItem(clientId: string): Promise<void> {
  const item = (await outboxItems()).find((i) => i.clientId === clientId);
  if (!item) return;
  await tx("items", "readwrite", (s) => s.put({ ...item, state: "waiting", nextAt: 0, error: undefined }));
  changed();
  void flushOutbox();
}
export async function discardItem(clientId: string): Promise<void> {
  await tx("items", "readwrite", (s) => s.delete(clientId));
  await tx("blobs", "readwrite", (s) => s.delete(clientId));
  changed();
}

export async function outboxCount(): Promise<number> {
  try {
    return (await outboxItems()).length;
  } catch {
    return 0;
  }
}

const listeners = new Set<() => void>();
function changed(): void {
  for (const l of listeners) l();
}

let started = false;
/** Flush on app open, when signal comes back, when the app comes to the front, and every 30 s while items wait. */
export function startOutbox(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void navigator.storage?.persist?.().catch(() => undefined);
  const kick = () => void flushOutbox();
  window.addEventListener("online", kick);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && kick());
  setInterval(async () => {
    if ((await outboxCount()) > 0) kick();
  }, 30_000);
  kick();
}

/** Live view of the queue (all jobs, or one job). */
export function useOutbox(jobUuid?: string): { items: OutboxItem[]; done: Awaited<ReturnType<typeof doneResults>> } {
  const [state, setState] = useState<{ items: OutboxItem[]; done: Awaited<ReturnType<typeof doneResults>> }>({ items: [], done: [] });
  useEffect(() => {
    startOutbox();
    let alive = true;
    const load = async () => {
      try {
        const [items, done] = await Promise.all([outboxItems(), doneResults()]);
        if (alive) setState({ items: items.filter((i) => !jobUuid || i.jobUuid === jobUuid), done: done.filter((d) => !jobUuid || d.jobUuid === jobUuid) });
      } catch {
        /* no IndexedDB */
      }
    };
    void load();
    listeners.add(load);
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      listeners.delete(load);
      clearInterval(t);
    };
  }, [jobUuid]);
  return state;
}
