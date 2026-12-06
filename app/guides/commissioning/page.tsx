"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { Md } from "@/components/site/Md";
import { findSupport, NoContent, Sources, SupportCard, useContent } from "@/components/site/guides-ui";
import { isExportStep, type CommStep } from "@/lib/site/guides";
import { DEFAULT_EXPORT_KW, DEFAULT_EXPORT_TEXT } from "@/lib/site/types";
import { ExportLimitCard, SiteIdsCard } from "@/components/site/JobIds";
import type { Brief } from "@/lib/site/brief";

/** Commissioning guide per brand: brand steps + the shared WA (Western Power / Synergy) section. Works offline. */
export default function CommissioningPage() {
  const { g, settings } = useContent();
  const [sel, setSel] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [job, setJob] = useState<{ brief: Brief; officePhone: string } | null>(null);
  const [jobId, setJobId] = useState("");
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const id = p.get("b") || (p.get("g") || "").replace(/^commissioning-/, "");
    if (id) setSel(id);
    const j = p.get("job");
    if (j) {
      setJobId(j);
      // Same request as the brief, so the service worker's offline copy of the brief answers it with no signal.
      fetch(`/api/site?op=brief&job=${encodeURIComponent(j)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d?.brief && setJob({ brief: d.brief, officePhone: d.officePhone || "" }))
        .catch(() => undefined);
    }
  }, []);
  // Job mode with no brand picked: pick the brand from the inverter on the job.
  useEffect(() => {
    if (sel || !job || !g) return;
    const text = `${job.brief.system.filter((s) => /inverter/i.test(s.label)).map((s) => s.value).join(" ")} ${job.brief.job.description}`.toLowerCase();
    const hit = g.commissioning.find((c2) => c2.brand.split(/[\s/]+/).some((w) => w.length > 2 && new RegExp(`\\b${w.toLowerCase().replace(/[^a-z0-9-]/g, "")}\\b`).test(text)));
    if (hit) setSel(hit.id);
  }, [job, g, sel]);
  useEffect(() => {
    if (sel) setDone(JSON.parse(localStorage.getItem(`comm-done:${sel}`) || "{}"));
  }, [sel]);
  const tick = (k: string) => {
    const next = { ...done, [k]: !done[k] };
    setDone(next);
    if (sel) localStorage.setItem(`comm-done:${sel}`, JSON.stringify(next));
  };
  const c = g?.commissioning.find((x) => x.id === sel) || null;
  const md = !c && sel ? g?.guides.find((x) => x.kind === "commissioning" && x.id === sel) : null;
  const exportText = settings?.exportLimitText || DEFAULT_EXPORT_TEXT;

  const Step = ({ s, k }: { s: CommStep; k: string }) => (
    <li className={`border-2 border-ink p-2 ${done[k] ? "bg-ok/10" : "bg-white"}`}>
      <label className="flex gap-2 items-start">
        <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={!!done[k]} onChange={() => tick(k)} />
        <span className="min-w-0">
          <b>{s.step}</b>
          {isExportStep(s.step) ? (
            <>
              {job?.brief.exportForJob && (
                <span className="block mt-1 bg-sun border-2 border-ink p-2" data-testid="export-job-value">
                  <span className="text-[11px] font-bold block">This job ({job.brief.job.jobNumber}): set the export limit to</span>
                  <span className="block text-3xl font-black leading-none">{job.brief.exportForJob.zero ? "0 kW (zero export)" : `${job.brief.exportForJob.kw} kW`}</span>
                  <span className="block text-xs mt-1">{job.brief.exportForJob.fromApproval ? `From the ${job.brief.prelim?.source || "approval"}${job.brief.prelim?.conditions.length ? ` · ${job.brief.prelim.conditions.join(" · ")}` : ""}` : `No prelim approval on this job: fixed default, max ${DEFAULT_EXPORT_KW} kW. Check with the office before commissioning.`}</span>
                  {job.brief.prelim?.installExportKw != null && job.brief.prelim.approvedExportKw != null && job.brief.prelim.approvedExportKw !== job.brief.prelim.installExportKw && (
                    <span className="block text-xs mt-1 font-bold">Approved max (AEL) {job.brief.prelim.approvedExportKw} kW is enabled later by Western Power: don't enter it now.</span>
                  )}
                  {s.detail && <span className="block text-xs mt-1 border-t border-ink pt-1">{c?.brand || "Brand"}: {s.detail}</span>}
                </span>
              )}
              <span className="block mt-1 bg-sun/60 border border-ink p-2 text-sm" data-testid="export-text"><span className="text-[11px] font-bold block">Infinity export limit (office setting)</span>{exportText}</span>
            </>
          ) : (
            <span className="block text-sm mt-0.5">{s.detail}</span>
          )}
          <Sources list={s.sources} />
        </span>
      </label>
    </li>
  );

  return (
    <>
      <Header back={sel ? "/guides/commissioning" : "/guides"} title={c ? `COMMISSION ${c.brand.toUpperCase()}` : "COMMISSIONING"} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        {job && (
          <section className="mb-4 space-y-2" data-testid="comm-job">
            <p className="font-bold">Job {job.brief.job.jobNumber} · <Link className="underline" href={`/jobs/${jobId}/brief`}>brief</Link></p>
            {job.brief.exportForJob && <ExportLimitCard brief={job.brief} officePhone={job.officePhone} compact />}
            {job.brief.siteIds && <SiteIdsCard brief={job.brief} />}
          </section>
        )}
        {!sel && (
          <>
            {g && !g.commissioning.length && !g.guides.some((x) => x.kind === "commissioning") && <NoContent what="Commissioning guides" />}
            <div className="grid grid-cols-2 gap-3" data-testid="comm-brands">
              {g?.commissioning.map((x) => (
                <button key={x.id} type="button" onClick={() => { setSel(x.id); history.replaceState(null, "", `?b=${x.id}${jobId ? `&job=${encodeURIComponent(jobId)}` : ""}`); }} className="border-2 border-ink bg-white p-3 text-left shadow-[3px_3px_0_#000]">
                  <span className="block font-bold text-lg">{x.brand}</span>
                  <span className="block text-xs text-muted line-clamp-2">{x.models}</span>
                </button>
              ))}
              {g?.guides.filter((x) => x.kind === "commissioning" && !g.commissioning.some((c2) => `commissioning-${c2.id}` === x.id)).map((x) => (
                <button key={x.id} type="button" onClick={() => setSel(x.id)} className="border-2 border-ink bg-white p-3 text-left"><b>{x.title}</b></button>
              ))}
            </div>
            <p className="mt-4 text-sm">Every guide includes the WA section (Western Power / EPWA / Synergy: Region B, export limit, emergency solar management).</p>
          </>
        )}
        {c && (
          <div data-testid="comm-guide">
            <p className="text-sm"><b>Models:</b> {c.models}</p>
            {c.app && <p className="text-sm"><b>App:</b> {c.app}</p>}
            {(() => { const sc = findSupport(g, c.brand, true); return sc ? <div className="mt-3"><SupportCard c={sc} compact /></div> : null; })()}
            <h2 className="mt-4 font-bold text-lg">{c.brand} steps</h2>
            <ol className="mt-2 space-y-2">{c.brandSteps.map((s, i) => <Step key={`b${i}`} s={s} k={`b${i}`} />)}</ol>
            <h2 className="mt-5 font-bold text-lg">WA requirements (all brands)</h2>
            <p className="text-xs text-muted">{c.waRegion}{c.gridCode ? ` · ${c.gridCode}` : ""}</p>
            <ol className="mt-2 space-y-2">{c.wa.map((s, i) => <Step key={`w${i}`} s={s} k={`w${i}`} />)}</ol>
            {c.toConfirm.length > 0 && (
              <section className="mt-4 bg-surface border-2 border-dashed border-ink p-2 text-sm">
                <p className="font-bold">Still to confirm</p>
                <ul className="list-disc pl-5">{c.toConfirm.map((t) => <li key={t}>{t}</li>)}</ul>
              </section>
            )}
            <Sources list={c.sources} />
            <p className="mt-3 text-[11px] text-muted">{c.disclaimer}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Link href="/jobs?form=solar-testing" className="tap grid place-items-center border-2 border-ink bg-sun font-bold text-sm">Test sheet</Link>
              <Link href="/jobs?go=stuck" className="tap grid place-items-center border-2 border-ink bg-ink text-sun font-bold text-sm">🆘 I'm stuck</Link>
            </div>
          </div>
        )}
        {md && <div className="bg-white border-2 border-ink p-3"><Md text={md.md} /></div>}
      </main>
    </>
  );
}
