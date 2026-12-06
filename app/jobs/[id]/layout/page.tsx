"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Header } from "@/components/Header";
import { MarkupCanvas } from "@/components/site/MarkupCanvas";
import { PhotoStrip } from "@/components/site/PhotoStrip";
import { SignStep } from "@/components/site/SignStep";
import { VariationView } from "@/components/site/VariationView";
import { compressPhoto } from "@/lib/client/image";
import { newClientId, sendSite, shareOrSms } from "@/lib/client/site";
import type { RawPhoto } from "@/lib/client/stock";
import type { Brief } from "@/lib/site/brief";
import { LAYOUT_REASONS, type Variation } from "@/lib/site/types";

/** Panel layout change approval: mark the new positions, reason, production impact, customer signs (or approve link). */
export default function LayoutPage() {
  const { id } = useParams<{ id: string }>();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [bg, setBg] = useState<{ src: string; label: string } | null>(null);
  const [markup, setMarkup] = useState<RawPhoto | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [impact, setImpact] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<RawPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Variation | null>(null);
  const [queued, setQueued] = useState(false);
  const [clientId] = useState(newClientId);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(`/api/site?op=brief&job=${encodeURIComponent(id)}`).then((r) => r.json()).then((d) => d.brief && setBrief(d.brief)).catch(() => undefined);
    const vid = new URLSearchParams(window.location.search).get("id");
    if (vid) fetch(`/api/site?op=variation&id=${encodeURIComponent(vid)}`).then((r) => r.json()).then((d) => d.variation && setSaved(d.variation)).catch(() => undefined);
  }, [id]);

  const j = brief?.job;
  const options: { src: string; label: string; key: string }[] = [];
  if (brief?.design.pylon?.snapshotUrl) options.push({ src: `/api/site/pylon-image/${id}`, label: "Pylon layout", key: "pylon" });
  for (const a of brief?.attachments || []) {
    if (a.kind === "image" && ["design", "roof"].includes(a.group)) options.push({ src: `/api/jobs/${id}/attachment/${a.uuid}`, label: a.group === "design" ? `Design: ${a.name}` : `Roof: ${a.name}`, key: `attachment:${a.uuid}` });
  }
  for (const a of (brief?.attachments || []).filter((x) => x.kind === "image" && x.group === "photo").slice(0, 6)) options.push({ src: `/api/jobs/${id}/attachment/${a.uuid}`, label: a.name, key: `attachment:${a.uuid}` });

  async function finish(sign: { signerName: string; signature: RawPhoto } | null) {
    if (!markup) return;
    setBusy(true);
    setError("");
    const r = await sendSite({
      clientId,
      op: "variation",
      label: `Layout change job ${j?.jobNumber}`,
      body: { kind: "layout", jobUuid: id, jobNumber: j?.jobNumber || "", address: j?.address || "", customer: j?.companyName || "", reason: notes, layout: { background: bg?.label.startsWith("Pylon") ? "pylon" : bg?.label || "photo", reasons, productionImpact: impact } },
      photos,
      markup,
      sign,
    });
    setBusy(false);
    if (!r.ok) return setError(r.error || "Could not save.");
    if (r.queued) return setQueued(true);
    const v = r.data?.variation as Variation;
    if (!sign) {
      const link = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "variation-link", id: v.id }) }).then((x) => x.json());
      if (link.url) await shareOrSms(`Hi, it's Infinity Electrical & Solar about job ${v.jobNumber}. We need to move some panels. Please review and approve here:`, link.url, brief?.contact?.phone).catch(() => undefined);
    }
    const full = await fetch(`/api/site?op=variation&id=${v.id}`).then((x) => x.json()).catch(() => null);
    setSaved(full?.variation || v);
  }

  if (saved) {
    return (
      <>
        <Header back={`/jobs/${id}`} title={`LAYOUT ${saved.jobNumber}`} />
        <main className="px-4 py-4 max-w-lg mx-auto pb-16">
          <h1 className="text-2xl font-bold">Panel layout change</h1>
          <VariationView v={saved} phone={brief?.contact?.phone} onChange={setSaved} />
        </main>
      </>
    );
  }
  if (queued) {
    return (
      <>
        <Header back={`/jobs/${id}`} title="LAYOUT CHANGE" />
        <main className="p-4 max-w-lg mx-auto" data-testid="layout-queued">
          <h1 className="text-2xl font-bold">Saved on this phone</h1>
          <p className="mt-2">No signal. The approval, marked-up layout and photos upload to ServiceM8 automatically when you're back in signal.</p>
        </main>
      </>
    );
  }

  return (
    <>
      <Header back={`/jobs/${id}`} title={`LAYOUT CHANGE ${j?.jobNumber || ""}`} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <h1 className="text-2xl font-bold">Panel layout change</h1>
        <p className="text-sm">Moving panels from the design needs the customer's OK before you install.</p>
        {!markup ? (
          <>
            <h2 className="mt-4 font-bold">1. Mark the new positions on…</h2>
            <div className="mt-2 grid grid-cols-2 gap-2" data-testid="layout-backgrounds">
              {options.map((o) => (
                <button key={o.key} type="button" onClick={() => setBg(o)} className={`border-2 ${bg?.src === o.src ? "border-ink bg-sun" : "border-line bg-white"} p-1 text-left`}>
                  <img src={o.src} alt="" className="w-full aspect-[4/3] object-cover" />
                  <span className="block text-xs font-bold truncate">{o.label}</span>
                </button>
              ))}
              <button type="button" onClick={() => file.current?.click()} className="border-2 border-dashed border-ink bg-white p-2 font-bold min-h-24" data-testid="layout-photo">📷 Take a roof photo</button>
              <input
                ref={file}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const p = await compressPhoto(f, 1600, 0.75);
                  setBg({ src: `data:${p.mime};base64,${p.base64}`, label: "Roof photo" });
                  e.target.value = "";
                }}
              />
            </div>
            {!options.length && <p className="text-xs text-muted mt-1">No Pylon layout image on the job. Use a roof photo (or a screenshot of the design).</p>}
            {bg && (
              <div className="mt-3">
                <MarkupCanvas src={bg.src} onExport={(p) => setMarkup(p)} />
              </div>
            )}
          </>
        ) : (
          <>
            <img src={`data:${markup.mime};base64,${markup.base64}`} alt="Marked-up layout" className="mt-3 w-full border-2 border-ink" data-testid="layout-markup" />
            <button type="button" className="mt-1 underline text-sm font-bold" onClick={() => setMarkup(null)}>Redo the markup</button>
            <h2 className="mt-4 font-bold">2. Why</h2>
            <div className="mt-2 flex flex-wrap gap-2" data-testid="layout-reasons">
              {LAYOUT_REASONS.map((r) => (
                <button key={r} type="button" onClick={() => setReasons(reasons.includes(r) ? reasons.filter((x) => x !== r) : [...reasons, r])} className={`tap px-3 border-2 border-ink font-bold ${reasons.includes(r) ? "bg-ink text-sun" : "bg-white"}`}>
                  {r}
                </button>
              ))}
            </div>
            <label className="block mt-3 font-bold text-sm">
              Production impact
              <input className="tap w-full border-2 border-ink px-3 mt-1" value={impact} onChange={(e) => setImpact(e.target.value)} placeholder="e.g. 2 panels move to the west roof: about 3% less a year" data-testid="layout-impact" />
            </label>
            <label className="block mt-3 font-bold text-sm">
              Notes for the customer
              <textarea className="w-full border-2 border-ink p-2 mt-1" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Whirlybird where panels 7 and 8 were drawn." />
            </label>
            <h2 className="mt-3 font-bold text-sm">Photos (vents, shading, roof condition)</h2>
            <PhotoStrip photos={photos} onChange={setPhotos} />
            {error && <p className="text-danger font-bold mt-2">{error}</p>}
            {reasons.length > 0 ? <SignStep kind="layout" busy={busy} onSign={(signerName, signature) => finish({ signerName, signature })} onLink={() => finish(null)} /> : <p className="mt-4 text-sm font-bold">Pick a reason to continue.</p>}
          </>
        )}
      </main>
    </>
  );
}
