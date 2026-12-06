"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { PhotoStrip } from "@/components/site/PhotoStrip";
import { SignStep } from "@/components/site/SignStep";
import { VariationView } from "@/components/site/VariationView";
import { variationTotalsClient } from "@/components/site/totals";
import { kvGet, kvSet } from "@/lib/client/db";
import { newClientId, sendSite, shareOrSms } from "@/lib/client/site";
import type { RawPhoto } from "@/lib/client/stock";
import type { VarItem, Variation } from "@/lib/site/types";

type Job = { uuid: string; jobNumber: string; address: string; companyName: string; contact?: { phone?: string } };

/** On-site variation: pick items from the office price list, photos + reason, customer signs (or approve link). */
export default function VariationPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [items, setItems] = useState<VarItem[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [photos, setPhotos] = useState<RawPhoto[]>([]);
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"pick" | "sign">("pick");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Variation | null>(null);
  const [queued, setQueued] = useState(false);
  const [clientId] = useState(newClientId);

  useEffect(() => {
    fetch(`/api/jobs/${id}`).then((r) => r.json()).then((d) => d.job && setJob(d.job)).catch(() => undefined);
    fetch("/api/site?op=var-items").then((r) => r.json()).then((d) => setItems(d.items || [])).catch(() => undefined);
    const vid = new URLSearchParams(window.location.search).get("id");
    if (vid) fetch(`/api/site?op=variation&id=${encodeURIComponent(vid)}`).then((r) => r.json()).then((d) => d.variation && setSaved(d.variation)).catch(() => undefined);
    kvGet<{ qty: Record<string, number>; reason: string }>(`variation-draft:${id}`).then((d) => d && (setQty(d.qty || {}), setReason(d.reason || "")));
  }, [id]);
  useEffect(() => {
    kvSet(`variation-draft:${id}`, { qty, reason }).catch(() => undefined);
  }, [id, qty, reason]);

  const lines = items.filter((i) => qty[i.id] > 0).map((i) => ({ itemId: i.id, name: i.name, unit: i.unit, qty: qty[i.id], price: i.price }));
  const t = variationTotalsClient(lines);
  const body = () => ({ kind: "variation", jobUuid: id, jobNumber: job?.jobNumber || "", address: job?.address || "", customer: job?.companyName || "", lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty })), reason });

  async function finish(sign: { signerName: string; signature: RawPhoto } | null) {
    setBusy(true);
    setError("");
    const r = await sendSite({ clientId, op: "variation", label: `Variation job ${job?.jobNumber}`, body: body(), photos, sign });
    setBusy(false);
    if (!r.ok) return setError(r.error || "Could not save.");
    await kvSet(`variation-draft:${id}`, null);
    if (r.queued) return setQueued(true);
    const v = r.data?.variation as Variation;
    if (!sign) {
      const link = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "variation-link", id: v.id }) }).then((x) => x.json());
      if (link.url) await shareOrSms(`Hi, it's Infinity Electrical & Solar about job ${v.jobNumber}. Please review and approve the extra work here:`, link.url, job?.contact?.phone).catch(() => undefined);
    }
    const full = await fetch(`/api/site?op=variation&id=${v.id}`).then((x) => x.json()).catch(() => null);
    setSaved(full?.variation || v);
  }

  if (saved) {
    return (
      <>
        <Header back={`/jobs/${id}`} title={`VARIATION ${saved.jobNumber}`} />
        <main className="px-4 py-4 max-w-lg mx-auto pb-16">
          <h1 className="text-2xl font-bold">Variation</h1>
          <VariationView v={saved} phone={job?.contact?.phone} onChange={setSaved} />
        </main>
      </>
    );
  }
  if (queued) {
    return (
      <>
        <Header back={`/jobs/${id}`} title="VARIATION" />
        <main className="p-4 max-w-lg mx-auto" data-testid="variation-queued">
          <h1 className="text-2xl font-bold">Saved on this phone</h1>
          <p className="mt-2">No signal. The variation{" "}and signature will upload to ServiceM8 automatically when you're back in signal. Nothing to enter twice.</p>
        </main>
      </>
    );
  }

  return (
    <>
      <Header back={`/jobs/${id}`} title={`VARIATION ${job?.jobNumber || ""}`} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-28">
        <h1 className="text-2xl font-bold">On-site variation</h1>
        <p className="text-sm text-muted">{job ? `${job.companyName}, ${job.address}` : "Loading job…"}</p>
        {step === "pick" ? (
          <>
            <h2 className="mt-4 font-bold">What extra work?</h2>
            <ul className="mt-2 space-y-2" data-testid="var-items">
              {items.map((i) => {
                const n = qty[i.id] || 0;
                return (
                  <li key={i.id} className={`border-2 p-3 ${n ? "border-ink bg-sun/40" : "border-line bg-white"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <button type="button" className="text-left flex-1" onClick={() => setQty({ ...qty, [i.id]: n ? 0 : 1 })} data-testid={`var-item-${i.id}`}>
                        <span className="font-bold block">{i.name}</span>
                        <span className={`text-xs ${i.price == null ? "text-danger font-bold" : "text-muted"}`}>{i.price == null ? "Price to be confirmed by the office" : `$${i.price.toFixed(2)} ex GST per ${i.unit}`}</span>
                        {i.note && <span className="block text-xs font-bold">{i.note}</span>}
                      </button>
                      {n > 0 && (
                        <span className="flex items-center gap-1">
                          <button type="button" className="tap w-10 border-2 border-ink font-bold bg-white" onClick={() => setQty({ ...qty, [i.id]: Math.max(0, n - 1) })}>−</button>
                          <input className="w-14 tap border-2 border-ink text-center font-bold" inputMode="decimal" value={n} onChange={(e) => setQty({ ...qty, [i.id]: Number(e.target.value) || 0 })} aria-label="Quantity" />
                          <button type="button" className="tap w-10 border-2 border-ink font-bold bg-white" onClick={() => setQty({ ...qty, [i.id]: n + 1 })}>+</button>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
              {!items.length && <li className="text-sm text-muted">No variation items yet. Ask the office to add them.</li>}
            </ul>
            <h2 className="mt-4 font-bold">Photos</h2>
            <PhotoStrip photos={photos} onChange={setPhotos} />
            <label className="block mt-4 font-bold">
              Why (what you found)
              <textarea className="w-full border-2 border-ink p-2 mt-1 min-h-24" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Old ceramic fuses, no room for the solar main switch. Board needs replacing." data-testid="var-reason" />
            </label>
            {error && <p className="text-danger font-bold mt-2">{error}</p>}
          </>
        ) : (
          <>
            <section className="mt-4 border-2 border-ink bg-white p-3" data-testid="var-review">
              <h2 className="font-bold text-lg">Extra work for {job?.companyName}</h2>
              <ul className="mt-2 text-sm">
                {lines.map((l) => (
                  <li key={l.itemId} className="flex justify-between border-b border-line py-1">
                    <span>{l.qty} × {l.name}</span>
                    <span className="font-bold">{l.price == null ? "Price TBC" : `$${(l.price * l.qty).toFixed(2)}`}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm">Ex GST ${t.exGst.toFixed(2)} · GST ${t.gst.toFixed(2)}</p>
              <p className="text-xl font-bold">Total ${t.incGst.toFixed(2)} inc GST{t.unpriced ? " + items to be priced" : ""}</p>
              <p className="mt-2 text-sm"><b>Why:</b> {reason}</p>
              {photos.length > 0 && <div className="mt-2 flex gap-1 overflow-x-auto">{photos.map((p, i) => <img key={i} src={`data:${p.mime};base64,${p.base64}`} alt="" className="h-16 w-16 object-cover border border-ink" />)}</div>}
            </section>
            {error && <p className="text-danger font-bold mt-2">{error}</p>}
            <SignStep kind="variation" busy={busy} onSign={(signerName, signature) => finish({ signerName, signature })} onLink={() => finish(null)} />
            <button type="button" className="mt-3 underline font-bold" onClick={() => setStep("pick")}>← Change items</button>
          </>
        )}
      </main>
      {step === "pick" && (
        <div className="fixed bottom-0 inset-x-0 bg-ink p-3 safe-bottom">
          <button type="button" data-testid="var-next" className="tap w-full max-w-lg mx-auto block bg-sun text-ink font-bold text-lg disabled:opacity-50" disabled={!lines.length || reason.trim().length < 3} onClick={() => setStep("sign")}>
            {lines.length ? `Next: customer approval (${lines.length} item${lines.length === 1 ? "" : "s"})` : "Pick at least one item"}
          </button>
        </div>
      )}
    </>
  );
}
