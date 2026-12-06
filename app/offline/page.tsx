"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { downloadForOffline, flushSiteQueue, offlineStatus, siteQueue, useOnline, usePending, type OfflineStatus, type QueuedSite } from "@/lib/client/site";

/** Offline mode: save jobs + guides for no-signal sites, and see what's waiting to sync. */
export default function OfflinePage() {
  const online = useOnline();
  const pending = usePending();
  const [status, setStatus] = useState<(OfflineStatus & { stale?: boolean }) | undefined>();
  const [busy, setBusy] = useState("");
  const [queue, setQueue] = useState<QueuedSite[]>([]);
  useEffect(() => {
    offlineStatus().then(setStatus);
    siteQueue().then(setQueue);
  }, [pending.total]);
  const parts = pending.parts as Record<string, number>;
  return (
    <>
      <Header back="/home" title="OFFLINE MODE" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <p className={`p-3 font-bold border-2 border-ink ${online ? "bg-ok text-white" : "bg-danger text-white"}`} data-testid="offline-state">
          {online ? "You have signal." : "No signal. You can still open saved jobs, guides and the handbook, fill forms, take signatures and log stock. Everything syncs when you're back in signal."}
        </p>
        <section className="mt-4">
          <h2 className="font-bold text-lg">Saved on this phone</h2>
          {status?.at ? (
            <div className="text-sm mt-1" data-testid="offline-saved">
              {status.stale && <p className="mb-2 p-2 border-2 border-danger font-bold" data-testid="offline-stale">Your saved job list is from an older version of the app. Tap Save again to get only the jobs scheduled to you.</p>}
              {status.linked === false && <p className="mb-2 p-2 border-2 border-ink font-bold" data-testid="offline-not-linked">You&apos;re not linked to a ServiceM8 staff member, ask the office.</p>}
              <p>Saved {new Date(status.at).toLocaleString("en-AU", { timeZone: "Australia/Perth" })}: {status.jobs.length} of your scheduled job brief(s) (today and upcoming) with {status.files} photo/document(s), handbook, fault codes, commissioning and stop-work guides, brand support, your van stock.</p>
              <ul className="mt-2 space-y-1">
                {status.jobs.map((j) => (
                  <li key={j.uuid}><Link className="underline font-bold" href={`/jobs/${j.uuid}/brief`}>Job {j.jobNumber}</Link> {j.address}{j.done ? " (done)" : ""}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm mt-1">Nothing saved yet.</p>
          )}
          <button
            type="button"
            data-testid="offline-download"
            disabled={!online || !!busy}
            className="mt-3 tap w-full bg-sun font-bold border-2 border-ink disabled:opacity-40"
            onClick={async () => {
              setBusy("Starting…");
              const s = await downloadForOffline(setBusy).catch(() => undefined);
              if (s) setStatus(s);
              setBusy("");
            }}
          >
            {busy || (online ? "⬇ Save my scheduled jobs for offline (today + next 7 days)" : "Needs signal to save")}
          </button>
          <p className="text-xs text-muted mt-1">Do this before heading to a remote site. It also refreshes each time you open the app with signal.</p>
        </section>
        <section className="mt-6">
          <h2 className="font-bold text-lg">Waiting to sync ({pending.total})</h2>
          <ul className="text-sm mt-1" data-testid="offline-pending">
            <li>Forms (Take 5, test sheets, warranty): {parts.forms || 0}</li>
            <li>Timesheet clock-ins/outs: {parts.time || 0}</li>
            <li>Stock (used, counts, checks): {parts.stock || 0}</li>
            <li>Variations, layout approvals, I'm stuck: {parts.site || 0}</li>
            <li>Check in/out, photos, notes, materials, completions: {parts.tech || 0}</li>
          </ul>
          {queue.length > 0 && (
            <ul className="mt-2 text-xs text-muted">
              {queue.map((q) => <li key={q.clientId}>· {q.label} ({new Date(q.at).toLocaleTimeString("en-AU", { timeZone: "Australia/Perth", hour: "numeric", minute: "2-digit" })})</li>)}
            </ul>
          )}
          {online && pending.total > 0 && (
            <button type="button" className="mt-2 tap w-full border-2 border-ink font-bold" onClick={() => flushSiteQueue()}>Sync now</button>
          )}
        </section>
        <section className="mt-6 text-sm">
          <h2 className="font-bold text-lg">Offline fault finding</h2>
          <p>The <Link className="underline font-bold" href="/guides">Fault finder</Link> searches the saved codes and guides on the phone, and the stop-work guides work step by step without signal. I'm stuck saves your question and the AI picks it up when signal returns.</p>
        </section>
      </main>
    </>
  );
}
