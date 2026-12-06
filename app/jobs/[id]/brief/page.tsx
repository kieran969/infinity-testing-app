"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { ExportLimitCard, SiteIdsCard } from "@/components/site/JobIds";
import type { Brief, BriefAttachment } from "@/lib/site/brief";

/** Full job brief from ServiceM8 (read-only), phone-first, cached for no-signal sites. */
export default function BriefPage() {
  const { id } = useParams<{ id: string }>();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [exportPolicy, setExportPolicy] = useState("");
  const [officePhone, setOfficePhone] = useState("");

  useEffect(() => {
    fetch(`/api/site?op=brief&job=${encodeURIComponent(id)}`)
      .then(async (r) => {
        if (r.status === 401) return void (window.location.href = `/?next=/jobs/${id}/brief`);
        setOffline(r.headers.get("X-Offline-Copy") === "1");
        const d = await r.json();
        if (!r.ok) return setError(d.error || "Could not load the brief.");
        setBrief(d.brief);
        if (d.exportPolicy) setExportPolicy(d.exportPolicy);
        if (d.officePhone) setOfficePhone(d.officePhone);
      })
      .catch(() => setError("No signal, and this job wasn't saved for offline. Open Offline mode next time you have signal."));
  }, [id]);

  if (!brief) {
    return (
      <>
        <Header back={`/jobs/${id}`} title="JOB BRIEF" />
        <main className="p-4">{error || "Loading the brief…"}</main>
      </>
    );
  }
  const j = brief.job;
  const att = (a: BriefAttachment) => `/api/jobs/${j.uuid}/attachment/${a.uuid}`;
  const photos = (g: BriefAttachment["group"]) => brief.attachments.filter((a) => a.group === g && a.kind === "image");
  const docs = brief.attachments.filter((a) => a.kind !== "image" && a.group !== "app");
  const pylon = brief.design.pylon;
  const section = (title: string, body: React.ReactNode, id2: string) => (
    <section className="mt-5" data-testid={`brief-${id2}`}>
      <h2 className="font-bold text-lg border-b-2 border-ink">{title}</h2>
      <div className="mt-2">{body}</div>
    </section>
  );
  const gallery = (list: BriefAttachment[]) => (
    <div className="grid grid-cols-3 gap-1">
      {list.map((a) => (
        <button key={a.uuid} type="button" onClick={() => setOpen(att(a))} className="aspect-square border border-ink overflow-hidden bg-surface">
          <img src={att(a)} alt={a.name} loading="lazy" className="w-full h-full object-cover" />
        </button>
      ))}
    </div>
  );

  return (
    <>
      <Header back={`/jobs/${id}`} title={`BRIEF ${j.jobNumber}`} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-24">
        {offline && <p className="mb-3 bg-danger text-white text-sm font-bold p-2" data-testid="brief-offline">Offline copy saved {new Date(brief.fetchedAt).toLocaleString("en-AU", { timeZone: "Australia/Perth" })}</p>}
        <div className="mb-4 space-y-2" data-testid="brief-top">
          {brief.exportForJob && <ExportLimitCard brief={brief} officePhone={officePhone} />}
          {brief.siteIds && <SiteIdsCard brief={brief} />}
          <Link href={`/guides/commissioning?job=${encodeURIComponent(j.uuid)}`} className="tap grid place-items-center border-2 border-ink bg-white font-bold" data-testid="brief-commissioning">⚙️ Commissioning guide for this job</Link>
        </div>
        <p className="text-sm font-bold text-sun-deep">{j.status}</p>
        <h1 className="text-2xl font-bold leading-tight">{j.companyName}</h1>
        <a className="text-lg underline block" href={`https://maps.google.com/?q=${encodeURIComponent(j.address)}`} target="_blank" rel="noopener noreferrer">{j.address}</a>
        {brief.contact && (
          <p className="mt-2 text-sm">
            Site contact: <b>{brief.contact.name}</b>{" "}
            {brief.contact.phone && <a className="font-bold underline" href={`tel:${brief.contact.phone.replace(/[^\d+]/g, "")}`}>{brief.contact.phone}</a>}
          </p>
        )}
        {brief.access.length > 0 && (
          <div className="mt-3 bg-sun border-2 border-ink p-3" data-testid="brief-access">
            <p className="font-bold">Access notes</p>
            <ul className="text-sm list-disc pl-5">{brief.access.map((a) => <li key={a}>{a}</li>)}</ul>
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
          <div className="border-2 border-ink p-2 bg-white" data-testid="brief-export">
            <p className="text-xs text-muted">Export in the job notes</p>
            <p className="font-bold">{brief.exportLimit ? (brief.exportLimit.kw === 0 ? "Zero export" : `${brief.exportLimit.kw} kW`) : "Not in the notes"}</p>
            {brief.exportLimit && <p className="text-xs text-muted">{brief.exportLimit.source}: “{brief.exportLimit.text}”</p>}
            {brief.exportLimit && brief.exportForJob?.fromApproval && brief.exportLimit.kw !== brief.exportForJob.kw && brief.exportLimit.kw !== brief.prelim?.approvedExportKw && <p className="text-xs font-bold text-danger" data-testid="brief-export-differs">Differs from the approval ({brief.exportForJob.kw} kW at installation): the approval wins.</p>}
          </div>
          <div className="border-2 border-ink p-2 bg-white">
            <p className="text-xs text-muted">NOC / network</p>
            <p className="text-xs">{brief.noc || "Nothing in the notes"}</p>
          </div>
        </div>
        {exportPolicy && (
          <details className="mt-2 border-2 border-ink bg-white p-2 text-sm" data-testid="brief-export-policy">
            <summary className="font-bold">Infinity export-limit rule</summary>
            <p className="mt-1">{exportPolicy}</p>
          </details>
        )}
        {brief.system.length > 0 &&
          section("System sold", (
            <dl className="text-sm grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {brief.system.map((s, i) => (
                <div key={i} className="contents">
                  <dt className="font-bold">{s.label}</dt>
                  <dd>{s.value}</dd>
                </div>
              ))}
            </dl>
          ), "system")}
        {section("Design / panel layout", (
          <div>
            {pylon?.snapshotUrl ? (
              <button type="button" onClick={() => setOpen(`/api/site/pylon-image/${j.uuid}`)} className="block w-full border-2 border-ink">
                <img src={`/api/site/pylon-image/${j.uuid}`} alt="Pylon panel layout" className="w-full" />
              </button>
            ) : brief.design.attachment?.kind === "image" ? (
              <button type="button" onClick={() => setOpen(att(brief.design.attachment!))} className="block w-full border-2 border-ink">
                <img src={att(brief.design.attachment)} alt={brief.design.attachment.name} className="w-full" />
              </button>
            ) : brief.design.attachment ? (
              <a href={att(brief.design.attachment)} target="_blank" rel="noopener noreferrer" className="tap grid place-items-center bg-ink text-sun font-bold">📄 Open {brief.design.attachment.name}</a>
            ) : (
              <p className="text-sm text-muted">No Pylon design attached to this job in ServiceM8.</p>
            )}
            {pylon && (
              <p className="mt-2 text-sm">
                Pylon: <b>{pylon.title}</b> {pylon.proposalPdfUrl && <a className="underline" href={pylon.proposalPdfUrl} target="_blank" rel="noopener noreferrer">proposal PDF</a>} {pylon.sitePlanPdfUrl && <a className="underline" href={pylon.sitePlanPdfUrl} target="_blank" rel="noopener noreferrer">site plan</a>} {pylon.sldPdfUrl && <a className="underline" href={pylon.sldPdfUrl} target="_blank" rel="noopener noreferrer">SLD</a>}
              </p>
            )}
            <Link href={`/jobs/${j.uuid}/layout`} className="mt-2 tap grid place-items-center border-2 border-ink font-bold bg-white">▦ Moving panels? Get customer approval</Link>
          </div>
        ), "design")}
        {photos("roof").length > 0 && section("Roof (sales photos)", gallery(photos("roof")), "roof")}
        {photos("switchboard").length > 0 && section("Switchboard / meter", gallery(photos("switchboard")), "switchboard")}
        {photos("photo").length > 0 && section("Other photos", gallery(photos("photo")), "photos")}
        {docs.length > 0 &&
          section("Documents", (
            <ul className="space-y-1">
              {docs.map((a) => (
                <li key={a.uuid}>
                  <a href={att(a)} target="_blank" rel="noopener noreferrer" className="block border border-ink bg-white p-2 text-sm font-bold">📄 {a.name}</a>
                </li>
              ))}
            </ul>
          ), "docs")}
        {section("Materials / line items", brief.materials.length ? (
          <ul className="text-sm space-y-1">
            {brief.materials.map((m, i) => (
              <li key={i} className="flex justify-between gap-2 border-b border-line py-1">
                <span>{m.name}{m.serials && <span className="block text-xs text-muted">S/N {m.serials}</span>}</span>
                <span className="font-bold">×{m.qty}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">No line items on the job. What was sold is in the description below.</p>, "materials")}
        {section("Job description", <p className="whitespace-pre-wrap text-sm bg-surface border border-line p-3">{j.description}</p>, "description")}
        {section("Job notes", (
          <ul className="space-y-2">
            {[...brief.notes].reverse().map((n) => (
              <li key={n.uuid} className="text-sm bg-white border border-line p-3 whitespace-pre-wrap">
                {n.createDate && <span className="block text-xs text-muted">{n.createDate.slice(0, 16)}</span>}
                {n.note}
              </li>
            ))}
            {!brief.notes.length && <li className="text-sm text-muted">No notes.</li>}
          </ul>
        ), "notes")}
        <p className="mt-6 text-xs text-muted">From ServiceM8 (read-only). Change anything in ServiceM8, not here.</p>
      </main>
      {open && (
        <button type="button" className="fixed inset-0 z-50 bg-black/90 grid place-items-center p-2" onClick={() => setOpen(null)} aria-label="Close">
          <img src={open} alt="" className="max-h-full max-w-full" />
        </button>
      )}
    </>
  );
}
