"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Header } from "@/components/Header";
import { findSupport, NoContent, SupportCard, useGuides } from "@/components/site/guides-ui";
import { categoryLabel, faultsForModel, type ModelEntry } from "@/lib/site/guides";

const COVER: Record<ModelEntry["coverage"], { label: string; cls: string }> = {
  yes: { label: "Codes from this exact manual", cls: "bg-ok/15 border-ok" },
  partial: { label: "Partly covered", cls: "bg-sun/50 border-ink" },
  no: { label: "Manual link only", cls: "bg-surface border-ink border-dashed" },
};

/** Pick a model Infinity buys → its manual(s), the saved fault codes for it and its commissioning guide. Works offline. */
export default function ModelsPage() {
  const g = useGuides();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("m");
    if (m != null && m !== "") setSel(Number(m));
  }, []);
  const models = g?.models || [];
  const cats = useMemo(() => [...new Set(models.map((m) => m.category))], [models]);
  const list = models
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => (!cat || m.category === cat) && (!q.trim() || `${m.brand} ${m.model} ${m.sku}`.toLowerCase().includes(q.trim().toLowerCase())));
  const brands = [...new Set(list.map((x) => x.m.brand))];
  const m = sel != null ? models[sel] : null;
  const codes = g && m ? faultsForModel(g, m) : [];
  const support = m ? findSupport(g, m.brand) : null;

  return (
    <>
      <Header back={m ? "/guides/models" : "/guides"} title="MODELS & MANUALS" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        {g && !models.length && <NoContent what="The model list" />}
        {m ? (
          <section data-testid="model-detail">
            <button type="button" className="text-sm underline mb-2" onClick={() => { setSel(null); history.replaceState(null, "", "/guides/models"); }}>← All models</button>
            <p className="text-xs text-muted">{m.brand} · {categoryLabel(m.category)}{m.sku ? ` · ${m.sku}` : ""}</p>
            <h1 className="text-2xl font-bold leading-tight">{m.model}</h1>
            <p className={`mt-2 border-2 p-2 text-sm font-bold ${COVER[m.coverage].cls}`} data-testid="model-coverage">{COVER[m.coverage].label}</p>
            {m.note && <p className="mt-1 text-sm">{m.note}</p>}
            <h2 className="mt-4 font-bold">📘 Manual{m.manuals.length === 1 ? "" : "s"}</h2>
            {m.manuals.length ? (
              <ul className="mt-1 space-y-2" data-testid="model-manuals">
                {m.manuals.map((l) => (
                  <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer" className="block border-2 border-ink bg-white p-2 font-bold underline break-words">{l.title}</a></li>
                ))}
              </ul>
            ) : <p className="text-sm">No manual link saved. Check the manufacturer's site or ask the AI.</p>}
            <p className="mt-1 text-[11px] text-muted">Manuals open on the manufacturer's site (needs signal).</p>
            {m.commissioning && (
              <Link href={`/guides/commissioning?b=${encodeURIComponent(m.commissioning)}`} className="mt-4 block tap border-2 border-ink bg-sun font-bold text-center p-3" data-testid="model-commissioning">⚙️ {m.brand} commissioning guide</Link>
            )}
            <h2 className="mt-4 font-bold">⚠️ Saved fault codes {codes.length ? `(${codes.length})` : ""}</h2>
            {codes.length ? (
              <ul className="mt-1 grid grid-cols-1 gap-1" data-testid="model-codes">
                {codes.map((i) => (
                  <li key={i}><Link href={`/guides/fault?f=${i}`} className="block border-2 border-ink bg-white px-2 py-1 text-sm"><b>{g!.faults[i].code}</b>{g!.faults[i].title ? ` · ${g!.faults[i].title}` : ""}</Link></li>
                ))}
              </ul>
            ) : <p className="text-sm">No saved codes for this exact model. Use the <Link href="/guides/fault" className="underline font-bold">photo fault finder</Link> or ask the AI from a job.</p>}
            {support && <div className="mt-4"><SupportCard c={support} compact /></div>}
          </section>
        ) : (
          <>
            <input className="tap w-full border-2 border-ink px-3 text-lg" placeholder="Model or SKU, e.g. H2-5K, KH9.9, Reserva" value={q} onChange={(e) => setQ(e.target.value)} data-testid="models-q" />
            <div className="mt-2 flex flex-wrap gap-2 text-sm">
              {["", ...cats].map((c) => (
                <button key={c || "all"} type="button" onClick={() => setCat(c)} className={`border-2 border-ink px-2 py-1 font-bold ${cat === c ? "bg-ink text-sun" : "bg-white"}`}>{c ? categoryLabel(c) : "All"}</button>
              ))}
            </div>
            <div className="mt-3 space-y-3" data-testid="models-list">
              {brands.map((b) => (
                <div key={b}>
                  <h2 className="text-sm font-bold uppercase text-muted">{b}</h2>
                  <ul className="mt-1 space-y-1">
                    {list.filter((x) => x.m.brand === b).map(({ m: x, i }) => (
                      <li key={i}>
                        <button type="button" onClick={() => { setSel(i); history.replaceState(null, "", `/guides/models?m=${i}`); window.scrollTo(0, 0); }} className="w-full text-left border-2 border-ink bg-white p-2">
                          <b className="block leading-tight">{x.model}</b>
                          <span className="text-xs text-muted">{categoryLabel(x.category)} · {x.manuals.length} manual{x.manuals.length === 1 ? "" : "s"} · {x.coverage === "yes" ? "codes ✓" : x.coverage === "partial" ? "codes partial" : "manual only"}{x.commissioning ? " · commissioning ✓" : ""}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {g && models.length > 0 && !list.length && <p className="text-sm">No model matches. Not on the list? Ask the AI from a job: it can search the manufacturer's manuals.</p>}
            </div>
          </>
        )}
      </main>
    </>
  );
}
