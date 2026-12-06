"use client";

import Link from "next/link";
import { useEffect } from "react";
import { flushSiteQueue, useOnline, usePending } from "@/lib/client/site";
import { flushOutbox, startOutbox } from "@/lib/client/outbox";

/** Offline banner + pending-sync count, on every screen. Syncs as soon as signal comes back. */
export function OfflineBar() {
  const online = useOnline();
  const pending = usePending();
  useEffect(() => {
    startOutbox();
    if (online) {
      flushSiteQueue().catch(() => undefined);
      flushOutbox().catch(() => undefined);
    }
  }, [online]);
  const show = !online || pending.total > 0;
  // The bar takes real space: the sticky header sits below it and the page moves down.
  useEffect(() => {
    document.documentElement.style.setProperty("--offline-h", show ? "24px" : "0px");
    return () => document.documentElement.style.setProperty("--offline-h", "0px");
  }, [show]);
  if (!show) return null;
  return (
    <>
    <div className="h-6" aria-hidden />
    <Link
      href="/offline"
      data-testid="offline-bar"
      className={`fixed top-0 inset-x-0 z-50 h-6 leading-6 text-center text-xs font-bold ${online ? "bg-sun text-ink" : "bg-danger text-white"}`}
    >
      {online ? `Syncing ${pending.total} saved item${pending.total === 1 ? "" : "s"}…` : `No signal: offline mode${pending.total ? ` · ${pending.total} waiting to sync` : ""}`}
    </Link>
    </>
  );
}
