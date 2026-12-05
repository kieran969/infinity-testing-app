"use client";

import { kvGet, kvSet } from "./db";

export type GpsFix = { lat: number; lng: number; acc?: number };
export type ClockAction = "in" | "out" | "break-start" | "break-end";
export type QueuedClock = { clientId: string; action: ClockAction; at: string; gps: GpsFix | null; gpsNote: string | null; day?: string; time?: string; late?: boolean; breakMinutes?: number | null };

const KEY = "time-queue";

/** Phone location with a 10 s limit. Never blocks a check-in: no fix = record without GPS and say why. */
export function getGps(timeoutMs = 10000): Promise<{ gps: GpsFix | null; note: string | null }> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ gps: null, note: "Location not available on this device" });
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve({ gps: null, note: "Location timed out" });
      }
    }, timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ gps: { lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6, acc: Math.round(p.coords.accuracy) }, note: null });
      },
      (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ gps: null, note: e.code === 1 ? "Location permission denied" : "Location unavailable" });
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 },
    );
  });
}

export async function timeQueue(): Promise<QueuedClock[]> {
  return (await kvGet<QueuedClock[]>(KEY)) || [];
}

async function send(item: QueuedClock): Promise<Response> {
  return fetch("/api/time/clock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) });
}

/**
 * Send a check in/out. If there is no signal it waits in the phone's queue (with the real time it happened)
 * and is sent when the phone is back online. Returns { queued } or the server answer.
 */
export async function clock(item: Omit<QueuedClock, "clientId" | "at"> & { at?: string }): Promise<{ ok: boolean; queued?: boolean; status?: number; data?: Record<string, unknown> }> {
  const full: QueuedClock = { clientId: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, at: item.at || new Date().toISOString(), ...item } as QueuedClock;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await kvSet(KEY, [...(await timeQueue()), full]);
    return { ok: true, queued: true };
  }
  try {
    const res = await send(full);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    await kvSet(KEY, [...(await timeQueue()), full]);
    return { ok: true, queued: true };
  }
}

/** Called on start-up and when the phone comes back online. Rejected items (422) are dropped and kept for display. */
export async function flushTimeQueue(): Promise<number> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
  const queue = await timeQueue();
  if (!queue.length) return 0;
  const remain: QueuedClock[] = [];
  const rejected: { item: QueuedClock; error: string }[] = [];
  let sent = 0;
  for (const item of queue) {
    try {
      const res = await send(item);
      if (res.ok) sent++;
      else if (res.status === 422 || res.status === 400) rejected.push({ item, error: ((await res.json().catch(() => ({}))) as { error?: string }).error || "Rejected" });
      else remain.push(item);
    } catch {
      remain.push(item);
    }
  }
  await kvSet(KEY, remain);
  if (rejected.length) await kvSet("time-rejected", [...((await kvGet<unknown[]>("time-rejected")) || []), ...rejected]);
  return sent;
}

function b64uToBytes(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

/** Ask for notification permission (must be from a tap) and save this phone's push subscription. */
export async function enablePush(): Promise<{ ok: boolean; message: string }> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
    return { ok: false, message: "This phone can't get notifications here. On iPhone, add the app to the Home Screen (iOS 16.4 or later) and open it from the icon." };
  }
  const key = (await fetch("/api/push").then((r) => r.json()).catch(() => ({}))) as { publicKey?: string; mode?: string };
  if (!key.publicKey && key.mode !== "mock") return { ok: false, message: "Notifications are not set up on the server yet." };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, message: "Notifications are blocked. Turn them on in the phone's Settings for this app." };
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && key.publicKey) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key.publicKey) as BufferSource });
  if (!sub) return { ok: false, message: "Could not subscribe this phone." };
  const res = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
  return res.ok ? { ok: true, message: "Notifications are on for this phone." } : { ok: false, message: "Could not save the subscription. Try again." };
}
