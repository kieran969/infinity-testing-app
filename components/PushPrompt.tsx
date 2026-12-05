"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { enablePush, isStandalone } from "@/lib/client/time";

/**
 * Shown when the app is opened from the Home Screen icon, the person is signed in, and notifications have not been
 * decided yet. iOS only allows the permission prompt from a tap inside the installed app (iOS 16.4+).
 */
export function PushPrompt() {
  const path = usePathname();
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Already allowed on this phone: make sure the subscription is saved for whoever is signed in now
  // (after a PIN reset, or when a phone changes hands). Once per app start.
  useEffect(() => {
    if (path === "/" || typeof Notification === "undefined" || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
    if (sessionStorage.getItem("push-resynced")) return;
    sessionStorage.setItem("push-resynced", "1");
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => sub && fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) }))
      .catch(() => undefined);
  }, [path]);

  useEffect(() => {
    if (path === "/") return;
    if (typeof Notification === "undefined" || Notification.permission !== "default") return;
    if (!isStandalone() && !new URLSearchParams(location.search).has("pushprompt")) return;
    if (localStorage.getItem("push-prompt-later") && Date.now() - Number(localStorage.getItem("push-prompt-later")) < 3 * 86400000) return;
    fetch("/api/me").then((r) => r.ok && r.json()).then((me) => me && setShow(true)).catch(() => undefined);
  }, [path]);

  if (!show) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 bg-ink text-white p-4 safe-bottom shadow-2xl" data-testid="push-prompt">
      <div className="max-w-xl mx-auto">
        <p className="font-bold">Turn on reminders?</p>
        <p className="text-sm text-white/80 mt-1">We'll remind you at 7am and 6pm if you forget to check in or out, and tell you when leave is approved.</p>
        {msg && <p className="text-sm text-sun font-bold mt-2">{msg}</p>}
        <div className="flex gap-2 mt-3">
          <button
            type="button"
            disabled={busy}
            className="tap flex-1 bg-sun text-ink font-bold"
            onClick={async () => {
              setBusy(true);
              const r = await enablePush();
              setBusy(false);
              setMsg(r.message);
              if (r.ok) setTimeout(() => setShow(false), 1500);
            }}
          >
            Turn on
          </button>
          <button
            type="button"
            className="tap px-4 border border-white/40 font-bold"
            onClick={() => {
              localStorage.setItem("push-prompt-later", String(Date.now()));
              setShow(false);
            }}
          >
            Later
          </button>
        </div>
      </div>
    </div>
  );
}
