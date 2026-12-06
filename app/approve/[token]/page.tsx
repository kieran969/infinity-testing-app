"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { SignaturePad } from "@/components/site/SignaturePad";
import { variationTotalsClient } from "@/components/site/totals";
import type { RawPhoto } from "@/lib/client/stock";
import type { Variation } from "@/lib/site/types";

type PublicVar = Pick<Variation, "id" | "kind" | "jobNumber" | "address" | "customer" | "status" | "lines" | "reason" | "photoIds" | "layout" | "createdByName" | "createdAt" | "signedAt" | "signerName" | "signedVia">;

/** Customer approve page (public link the installer shared). Needs signal. */
export default function ApprovePage() {
  const { token } = useParams<{ token: string }>();
  const [v, setV] = useState<PublicVar | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [sig, setSig] = useState<RawPhoto | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/approve/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) return setError(d.error || "This link isn't valid.");
        setV(d.variation);
      })
      .catch(() => setError("Couldn't load. Check your internet connection and try again."));
  }, [token]);

  async function submit() {
    if (!sig) return;
    setBusy(true);
    setError("");
    const r = await fetch(`/api/approve/${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ signerName: name, signature: sig, agree }) }).catch(() => null);
    setBusy(false);
    if (!r) return setError("No internet connection. Try again when you have signal.");
    const d = await r.json();
    if (!r.ok) return setError(d.error || Object.values(d.issues || {})[0] || "Couldn't save.");
    setV(d.variation);
  }

  const photo = (id: string) => `/api/approve/${encodeURIComponent(token)}/photo/${id}`;
  const t = v ? variationTotalsClient(v.lines) : null;
  return (
    <main className="max-w-lg mx-auto p-4 pb-16">
      <header className="bg-ink text-white p-4 -mx-4 -mt-4 mb-4 flex items-center gap-3">
        <img src="/brand/logo.png" alt="" className="h-10 w-10" />
        <div>
          <p className="font-bold">Infinity Electrical &amp; Solar</p>
          <p className="text-xs text-sun">{v?.kind === "layout" ? "Panel layout change" : "Variation"} for your approval</p>
        </div>
      </header>
      {error && <p className="bg-danger text-white p-3 font-bold" data-testid="approve-error">{error}</p>}
      {!v && !error && <p>Loading…</p>}
      {v && (
        <>
          <p className="text-sm text-muted">Job {v.jobNumber}</p>
          <h1 className="text-2xl font-bold">{v.customer || "Your solar installation"}</h1>
          <p>{v.address}</p>
          <p className="text-sm mt-1">From your installer {v.createdByName}, {new Date(v.createdAt).toLocaleString("en-AU", { timeZone: "Australia/Perth", dateStyle: "medium", timeStyle: "short" })}</p>
          {v.kind === "variation" ? (
            <section className="mt-4 bg-white border-2 border-ink p-3">
              <h2 className="font-bold">Extra work</h2>
              <ul className="text-sm mt-2">
                {v.lines.map((l, i) => (
                  <li key={i} className="flex justify-between border-b border-line py-1">
                    <span>{l.qty} × {l.name}</span>
                    <span className="font-bold">{l.price == null ? "Price to be confirmed" : `$${(l.price * l.qty).toFixed(2)} ex GST`}</span>
                  </li>
                ))}
              </ul>
              {t && <p className="mt-2 font-bold text-lg">Total ${t.incGst.toFixed(2)} inc GST{t.unpriced ? " + items priced before invoicing" : ""}</p>}
            </section>
          ) : (
            v.layout && (
              <section className="mt-4 bg-white border-2 border-ink p-3">
                <h2 className="font-bold">New panel positions</h2>
                <img src={photo(v.layout.markupPhotoId)} alt="Marked-up layout" className="mt-2 w-full border border-ink" />
                <p className="mt-2 text-sm"><b>Why:</b> {v.layout.reasons.join(", ")}</p>
                <p className="text-sm"><b>Effect on production:</b> {v.layout.productionImpact || "None expected"}</p>
              </section>
            )
          )}
          {v.reason && <p className="mt-3 text-sm"><b>Installer's notes:</b> {v.reason}</p>}
          {v.photoIds.length > 0 && (
            <div className="mt-3 grid grid-cols-3 gap-1">
              {v.photoIds.map((p) => <img key={p} src={photo(p)} alt="" className="aspect-square object-cover border border-ink" />)}
            </div>
          )}
          {v.status === "signed" ? (
            <p className="mt-6 bg-ok text-white p-4 font-bold text-lg" data-testid="approve-done">
              Approved by {v.signerName}. Thank you! Your installer has been notified on the job.
            </p>
          ) : v.status === "awaiting" ? (
            <section className="mt-6 bg-white border-2 border-ink p-3" data-testid="approve-sign">
              <label className="block text-sm font-bold">
                Your full name
                <input className="tap w-full border-2 border-ink px-3 mt-1 text-lg" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </label>
              <div className="mt-3"><SignaturePad onChange={setSig} /></div>
              <label className="flex gap-2 items-start mt-3 text-sm">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>{v.kind === "layout" ? "I approve the panel layout change shown above." : "I approve the extra work and prices shown above."}</span>
              </label>
              <button type="button" onClick={submit} disabled={busy || !sig || name.trim().length < 2 || !agree} className="mt-3 tap w-full bg-ok text-white font-bold text-lg disabled:opacity-40">{busy ? "Saving…" : "Approve"}</button>
              <p className="text-xs text-muted mt-2">Questions? Talk to your installer or reply to the message they sent you.</p>
            </section>
          ) : (
            <p className="mt-6 font-bold">This request was withdrawn.</p>
          )}
        </>
      )}
    </main>
  );
}
