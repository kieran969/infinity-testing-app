"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { PhotoStrip } from "@/components/site/PhotoStrip";
import { findSupport, NoContent, Sources, SupportCard, useGuides } from "@/components/site/guides-ui";
import { kvSet } from "@/lib/client/db";
import { useOnline } from "@/lib/client/site";
import type { RawPhoto } from "@/lib/client/stock";
import { codeVariants, modelsIn, normCode, searchGuides, type FaultEntry } from "@/lib/site/guides";

type Read = { brand: string; model: string; code: string; screenText: string; device: string; ok: boolean };

/** Photo fault finder: photo of the error screen → brand/code → saved steps → support / warranty / AI. */
export default function FaultFinderPage() {
  const g = useGuides();
  const online = useOnline();
  const [photos, setPhotos] = useState<RawPhoto[]>([]);
  const [read, setRead] = useState<Read | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [pick, setPick] = useState<number | null>(null);

  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get("f");
    if (f) setPick(Number(f));
  }, []);

  async function readPhoto(p: RawPhoto) {
    setBusy(true);
    setError("");
    const r = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "fault-read", photo: p, hint: q }) }).catch(() => null);
    setBusy(false);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok || !d.read?.ok) return setError(r ? "Couldn't read the screen. Type the code below instead." : "Reading a photo needs signal. Type the code below to search the saved guides.");
    setRead(d.read);
    setQ([d.read.brand, d.read.code].filter(Boolean).join(" "));
  }

  const query = q.trim();
  const exact: number[] = g && (read?.code || query)
    ? g.faults.map((f, i) => ({ f, i })).filter(({ f }) => {
        const raw = read?.code || query.replace(/^\S+\s+/, "") || query;
        const c = normCode(raw);
        const alt = normCode(query.split(/\s+/).find((w) => /\d/.test(w)) || "");
        const v = codeVariants(f.code);
        return !!c && (v.has(c) || (!!alt && v.has(alt))) && (!read?.brand || !f.brand || f.brand.toLowerCase().split(/\s+/)[0] === read.brand.toLowerCase().split(/\s+/)[0]);
      }).map(({ i }) => i)
    : [];
  const hits = g && query.length > 1 ? searchGuides(g, query, 8).filter((h) => h.type === "fault" && !exact.includes(Number(h.ref.split(":")[1]))) : [];
  const shown: FaultEntry | null = g && pick != null ? g.faults[pick] || null : g && exact.length === 1 ? g.faults[exact[0]] : null;
  const brand = shown?.brand || read?.brand || query.split(/\s+/)[0] || "";
  const support = findSupport(g, brand);
  // The model on the screen/label (or typed) → its manual and the codes saved for it.
  const model = g ? modelsIn(g, [read?.brand, read?.model, read?.screenText, query].filter(Boolean).join(" "), 1)[0] || null : null;
  const modelIdx = model && g ? g.models.indexOf(model) : -1;

  async function toWarranty() {
    await kvSet("warranty-prefill:any", {
      errorCodes: shown?.code || read?.code || "",
      inverterMake: shown?.brand || read?.brand || "",
      inverterModel: read?.model || "",
      faultDescription: [read?.screenText ? `Screen shows: ${read.screenText}` : "", shown ? `${shown.code} ${shown.title}: ${shown.meaning}` : ""].filter(Boolean).join(". "),
    });
    window.location.href = "/jobs?form=warranty-claim";
  }

  return (
    <>
      <Header back="/guides" title="PHOTO FAULT FINDER" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <p className="text-sm">Photo of the inverter/battery screen, error LEDs, app alarm or rating label. The AI reads the brand and code, then the saved steps come up.</p>
        <div className="mt-2">
          <PhotoStrip photos={photos} max={1} testId="fault-photo" onChange={(p) => { setPhotos(p); if (p[0]) void readPhoto(p[0]); }} />
        </div>
        <Link href="/guides/models" className="mt-2 block border-2 border-ink bg-white p-2 text-sm font-bold" data-testid="pick-model">📘 Pick a model: its manual, codes and commissioning →</Link>
        {busy && <p className="mt-2 font-bold">Reading the screen…</p>}
        {!online && <p className="mt-2 text-sm bg-sun p-2 border-2 border-ink">No signal: photo reading is off. Type the code to search the saved codes on this phone.</p>}
        {error && <p className="mt-2 text-danger font-bold">{error}</p>}
        {read?.ok && (
          <div className="mt-3 bg-white border-2 border-ink p-3 text-sm" data-testid="fault-read">
            <p><b>Read:</b> {[read.brand, read.model].filter(Boolean).join(" ") || "Unknown device"} {read.code ? <>· code <b>{read.code}</b></> : "· no code seen"}</p>
            {read.screenText && <p className="text-xs text-muted mt-1">“{read.screenText}”</p>}
          </div>
        )}
        {model && (
          <Link href={`/guides/models?m=${modelIdx}`} className="mt-3 block border-2 border-ink bg-sun/40 p-2 text-sm" data-testid="fault-model">
            <b>{model.brand} {model.model}</b>
            <span className="block text-xs">{model.manuals.length ? `📘 ${model.manuals[0].title}` : "No manual saved"} · {model.coverage === "yes" ? "saved codes from this manual" : model.coverage === "partial" ? "codes partly covered" : "manual link only"} →</span>
          </Link>
        )}
        <input className="mt-3 tap w-full border-2 border-ink px-3 text-lg" value={q} onChange={(e) => { setQ(e.target.value); setPick(null); setRead(null); }} placeholder="Brand + code, e.g. Fronius 567" data-testid="fault-q" />
        {g && !g.faults.length && <NoContent what="Fault codes" />}
        {shown ? (
          <section className="mt-4 bg-white border-2 border-ink p-3" data-testid="fault-entry">
            <p className="text-xs text-muted">{shown.brand}{shown.model ? ` · ${shown.model}` : ""}</p>
            <h2 className="text-xl font-bold">{shown.code}{shown.title ? `: ${shown.title}` : ""}</h2>
            {shown.safety && <p className="mt-2 bg-danger text-white p-2 text-sm font-bold">⚠ {shown.safety}</p>}
            {shown.meaning && <p className="mt-2 text-sm">{shown.meaning}</p>}
            {shown.cause && <p className="mt-1 text-sm"><b>Likely cause:</b> {shown.cause}</p>}
            {shown.steps.length > 0 && (
              <>
                <p className="mt-2 text-sm font-bold">On site (isolate and prove dead before hands-on checks)</p>
                <ol className="mt-1 list-decimal pl-5 text-sm space-y-1">{shown.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                {shown.fixSource === "practice" && <p className="mt-1 text-xs bg-sun/50 p-1">The manual only says "contact after-sales": these are general installer steps. Confirm with the manufacturer.</p>}
              </>
            )}
            {(shown.warrantyText || shown.warranty) && <p className={`mt-2 text-sm ${shown.warranty ? "font-bold" : ""}`}>🛡 {shown.warrantyText || "Often a warranty fault: gather serial, photos and monitoring data."}</p>}
            {shown.warranty && shown.warrantyProcess && <p className="mt-1 text-xs">{shown.warrantyProcess.replace(/\s*\(Warranty playbook[^)]*\)/, "")}</p>}
            {shown.ref && <p className="mt-2 text-xs text-muted">Manual: {shown.ref}</p>}
            <Sources list={shown.sources} />
            {g?.disclaimer && <p className="mt-2 text-[11px] text-muted">{g.disclaimer}</p>}
          </section>
        ) : (
          exact.length > 1 && (
            <ul className="mt-3 space-y-1">{exact.map((i) => <li key={i}><button type="button" className="underline" onClick={() => setPick(i)}>{g!.faults[i].brand} {g!.faults[i].model} {g!.faults[i].code}</button></li>)}</ul>
          )
        )}
        {!shown && hits.length > 0 && (
          <ul className="mt-3 space-y-2">
            {hits.map((h) => (
              <li key={h.ref}><button type="button" onClick={() => setPick(Number(h.ref.split(":")[1]))} className="w-full text-left border-2 border-ink bg-white p-2"><b>{h.title}</b><span className="block text-xs">{h.snippet.slice(0, 120)}</span></button></li>
            ))}
          </ul>
        )}
        {(shown || read?.ok || query) && (
          <div className="mt-4 space-y-2">
            {support && <SupportCard c={support} compact />}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="tap border-2 border-ink bg-sun font-bold" onClick={toWarranty} data-testid="fault-warranty">🛡 Warranty claim</button>
              <Link href="/jobs?go=stuck" className="tap grid place-items-center border-2 border-ink bg-ink text-sun font-bold">🆘 Ask the AI</Link>
            </div>
            <Link href="/guides/stop-work" className="block text-sm underline">⛔ Unsafe? Stop-work guides</Link>
          </div>
        )}
      </main>
    </>
  );
}
