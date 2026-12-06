"use client";

import { useEffect, useState } from "react";
import { enablePush, isStandalone } from "@/lib/client/time";
import { sendStock } from "@/lib/client/stock";

/** "Last one used / ran out" and "Running low": opens a restock reminder that repeats until someone restocks or orders it. */
export function RemindButtons({ locationId, itemId, description, compact = false, onDone }: { locationId: string; itemId: string; description: string; compact?: boolean; onDone?: (msg: string) => void }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const raise = async (kind: "out" | "low") => {
    setBusy(true);
    const r = await sendStock(`Restock reminder: ${description}`, { op: "remind", locationId, itemId, kind });
    setBusy(false);
    const text = r.queued
      ? "Saved on the phone: the reminder starts when you're back online."
      : r.ok
        ? (r.data as { existed?: boolean })?.existed ? "Already on the restock reminders. It keeps reminding until it's restocked." : "Reminder on: it keeps popping up until someone marks it restocked."
        : r.data?.error || "Could not save the reminder.";
    setMsg(text);
    onDone?.(text);
  };
  const btn = `border-2 border-ink font-bold ${compact ? "px-2 py-1 text-xs" : "tap flex-1 text-sm"}`;
  return (
    <div data-testid="remind-buttons">
      <div className="flex gap-2">
        <button type="button" disabled={busy} className={`${btn} bg-danger text-white`} onClick={() => raise("out")} data-testid="remind-out">🔔 Last one used / ran out</button>
        <button type="button" disabled={busy} className={`${btn} bg-white`} onClick={() => raise("low")} data-testid="remind-low">Running low</button>
      </div>
      {msg && !onDone && <p className="text-xs font-bold mt-1" data-testid="remind-msg">{msg}</p>}
    </div>
  );
}

/** Banner when this phone can't get the reminder pushes yet: permission not given or no subscription saved. */
export function PushBanner({ why = "Restock reminders" }: { why?: string }) {
  const [state, setState] = useState<"unknown" | "on" | "off" | "blocked" | "unsupported">("unknown");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) return setState("unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    if (Notification.permission !== "granted") return setState("off");
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setState(sub ? "on" : "off"))
      .catch(() => setState("off"));
  }, []);
  if (state === "on" || state === "unknown") return null;
  const ios = typeof navigator !== "undefined" && /iPhone|iPad/.test(navigator.userAgent);
  return (
    <div className="border-2 border-ink bg-sun p-3 text-sm" data-testid="push-banner">
      <p className="font-bold">🔕 Notifications are off on this phone</p>
      <p className="mt-1">
        {state === "blocked"
          ? `${why} can't pop up: notifications are blocked. Turn them on in the phone's Settings for this app.`
          : state === "unsupported" || (ios && !isStandalone())
            ? `${why} need the app on your Home Screen. On iPhone: Share → Add to Home Screen, open it from the icon, then turn notifications on.`
            : `${why} will only show inside the app until you turn notifications on.`}
      </p>
      {state === "off" && !(ios && !isStandalone()) && (
        <button type="button" className="mt-2 tap w-full bg-ink text-sun font-bold" data-testid="push-enable" onClick={async () => { const r = await enablePush(); setMsg(r.message); if (r.ok) setState("on"); }}>
          Turn on notifications
        </button>
      )}
      {msg && <p className="mt-1 font-bold">{msg}</p>}
    </div>
  );
}
