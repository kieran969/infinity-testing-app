"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { newClientId, sendSite } from "@/lib/client/site";
import type { Brief } from "@/lib/site/brief";
import { DEFAULT_EXPORT_KW } from "@/lib/site/types";

const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, "")}`;

function Copy({ value, id }: { value: string; id: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="shrink-0 border-2 border-ink bg-white px-3 py-2 font-bold text-sm"
      data-testid={`copy-${id}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          /* old browsers: the number is selectable */
        }
        setOk(true);
        setTimeout(() => setOk(false), 1500);
      }}
    >
      {ok ? "Copied ✓" : "Copy"}
    </button>
  );
}

/** "Export limit for this job" from the Western Power / Synergy preliminary approval (top of the brief and the commissioning guide). */
export function ExportLimitCard({ brief, officePhone, compact }: { brief: Brief; officePhone?: string; compact?: boolean }) {
  const p = brief.prelim;
  const e = brief.exportForJob;
  if (!p || (!e.fromApproval && !p.unread)) {
    return (
      <div className="border-4 border-danger bg-amber-50 p-3" data-testid="prelim-none">
        <p className="text-xs font-bold uppercase">Export limit for this job</p>
        <p className="text-2xl font-black leading-tight">Max {DEFAULT_EXPORT_KW} kW</p>
        <p className="text-sm font-bold mt-1">{p ? `Approval found (${p.source}) but no export figure in it. Don't set export above the ${DEFAULT_EXPORT_KW} kW fixed default; check with the office before commissioning.` : e.text}</p>
        <div className="mt-2 flex gap-2 flex-wrap">
          {officePhone ? (
            <a href={telHref(officePhone)} className="tap px-4 grid place-items-center bg-ink text-sun font-bold" data-testid="call-office">📞 Call the office</a>
          ) : (
            <Link href={`/jobs/${brief.job.uuid}?go=stuck`} className="tap px-4 grid place-items-center bg-ink text-sun font-bold" data-testid="ask-office">🆘 Ask the office</Link>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className={`border-4 ${p.mismatches.length ? "border-danger" : "border-ink"} bg-sun p-3`} data-testid="prelim-card">
      <p className="text-xs font-bold uppercase">Export limit for this job</p>
      {p.unread && !e.fromApproval ? (
        <>
          <p className="text-xl font-black">Approval attached, not read yet</p>
          <p className="text-sm">Open <b>{p.source.replace(/^approval: /, "")}</b> and set export to what it says. Until then: max {DEFAULT_EXPORT_KW} kW.</p>
          {p.attachmentId && <a className="underline font-bold text-sm" href={`/api/jobs/${brief.job.uuid}/attachment/${p.attachmentId}`} target="_blank" rel="noreferrer">📄 Open the approval</a>}
        </>
      ) : (
        <>
          {p.installExportKw != null && <p className="text-xs font-bold mt-1">Set at installation / commissioning</p>}
          <p className="text-4xl font-black leading-none mt-1" data-testid="prelim-export">{e.zero ? "Zero export" : `${e.kw} kW`}</p>
          {p.installExportKw != null && p.approvedExportKw != null && p.approvedExportKw !== p.installExportKw && (
            <p className="text-sm mt-1 border-l-4 border-ink pl-2" data-testid="prelim-ael">
              Approved max (AEL) <b>{p.approvedExportKw} kW</b>: Western Power enables it later through metering / remote control. <b>Don't set it now.</b>
            </p>
          )}
          <p className="text-sm mt-1">
            {p.ref ? <>Ref <b data-testid="prelim-ref">{p.ref}</b></> : "No reference read"}
            {p.date ? <> · {p.date}</> : null}
            {p.phases ? <> · {p.phases}</> : null}
            {p.expires ? <> · expires {p.expires}</> : null}
          </p>
          {!compact && (
            <p className="text-sm">
              Approved: {p.inverterKw != null ? `inverter ${p.inverterKw} kVA` : "inverter capacity not read"}
              {p.pvKw != null ? ` · PV ${p.pvKw} kW` : ""}
              {p.batteryKwh != null ? ` · battery ${p.batteryKwh} kWh` : ""}
            </p>
          )}
          {p.conditions.length > 0 && (
            <ul className="mt-1 flex flex-wrap gap-1" data-testid="prelim-conditions">
              {p.conditions.map((c) => <li key={c} className="bg-ink text-white text-xs font-bold px-2 py-0.5">{c}</li>)}
            </ul>
          )}
          <p className="text-[11px] mt-1">From {p.source}</p>
        </>
      )}
      {!!p.notes?.length && (
        <div className="mt-2 border-2 border-ink bg-white p-2 text-sm" data-testid="prelim-note">
          {p.notes.map((m) => <p key={m}>ℹ {m}</p>)}
        </div>
      )}
      {p.mismatches.length > 0 && (
        <div className="mt-2 bg-danger text-white p-2 text-sm font-bold" data-testid="prelim-mismatch">
          ⚠ Installed system doesn't match the approval:
          <ul className="list-disc pl-5 font-normal">{p.mismatches.map((m) => <li key={m}>{m}</li>)}</ul>
          <span className="font-normal">Don't commission above the approval: check with the office.</span>
          {officePhone && <a href={telHref(officePhone)} className="block underline mt-1">📞 Call the office</a>}
        </div>
      )}
    </div>
  );
}

/** NMI and meter number in big text with copy buttons, where each came from, warnings, and "confirm the meter on site". */
export function SiteIdsCard({ brief, onConfirmed }: { brief: Brief; onConfirmed?: (meter: string) => void }) {
  const ids = brief.siteIds;
  const [open, setOpen] = useState(false);
  const [meter, setMeter] = useState(ids.meter?.value || "");
  const [nmi, setNmi] = useState("");
  const [photo, setPhoto] = useState<{ mime: string; base64: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const confirmed = local || ids.confirmed?.meter || null;
  const warnings = local ? ids.warnings.filter((w) => !/No meter number found/.test(w)) : ids.warnings;

  const takePhoto = async (f: File) => {
    const url = await new Promise<string>((res) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = img.width * s;
        c.height = img.height * s;
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL("image/jpeg", 0.85));
      };
      img.src = URL.createObjectURL(f);
    });
    const p = { mime: "image/jpeg", base64: url.split(",")[1] };
    setPhoto(p);
    setMsg("Reading the meter…");
    try {
      const r = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "meter-read", photo: p }) });
      const d = await r.json();
      if (d.meter) setMeter(d.meter);
      if (d.nmi) setNmi(d.nmi);
      setMsg(d.meter ? `Read ${d.meter} from the photo: check it matches the meter face.` : d.note || "Type the number from the meter face.");
    } catch {
      setMsg("No signal: type the number. The photo is saved with it.");
    }
  };
  const save = async () => {
    setBusy(true);
    const r = await sendSite({ op: "meter-confirm", label: `Meter confirmed on job ${brief.job.jobNumber}`, clientId: newClientId(), body: { jobUuid: brief.job.uuid, jobNumber: brief.job.jobNumber, meter, nmi }, photos: photo ? [photo] : [] });
    setBusy(false);
    if (!r.ok) return setMsg(r.error || "Could not save.");
    setLocal(meter.toUpperCase().replace(/\s/g, ""));
    setOpen(false);
    setMsg(r.queued ? "Saved on the phone: it syncs when you have signal." : "✓ Meter number confirmed and saved in the app.");
    onConfirmed?.(meter);
  };

  const Big = ({ label, v, id, problem, all }: { label: string; v: { value: string; source: string } | null; id: string; problem: string | null; all: { value: string; source: string }[] }) => (
    <div className={`border-2 ${problem || !v ? "border-danger" : "border-ink"} bg-white p-2`} data-testid={`id-${id}`}>
      <p className="text-xs font-bold uppercase">{label}</p>
      {v ? (
        <div className="flex items-center gap-2">
          <p className="text-3xl font-black tracking-wider font-mono break-all flex-1" data-testid={`id-${id}-value`}>{v.value}</p>
          <Copy value={v.value} id={id} />
        </div>
      ) : (
        <p className="text-xl font-bold text-danger">Not found</p>
      )}
      {v && <p className="text-[11px] text-muted">{v.source === "confirmed on site" ? "Confirmed on site" : `From ${v.source}`}{all.length > 1 ? ` · also in ${all.filter((x) => x.source !== v.source).map((x) => x.source).join(", ")}` : ""}</p>}
      {problem && <p className="text-xs font-bold text-danger">{problem}</p>}
    </div>
  );

  return (
    <div className="space-y-2" data-testid="site-ids">
      <Big label="NMI" v={ids.nmi} id="nmi" problem={ids.nmiProblem} all={ids.nmiAll} />
      <Big label={confirmed ? "Meter number (confirmed on site ✓)" : "Meter number"} v={confirmed ? { value: confirmed, source: "confirmed on site" } : ids.meter} id="meter" problem={ids.meterProblem} all={ids.meterAll} />
      {warnings.length > 0 && (
        <ul className="bg-amber-50 border-2 border-amber-500 p-2 text-sm list-disc pl-6" data-testid="id-warnings">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      {!open ? (
        <button type="button" className="tap w-full border-2 border-ink bg-white font-bold" onClick={() => setOpen(true)} data-testid="meter-confirm-open">
          {confirmed ? "Re-check the meter number" : "✓ Confirm the meter number on site"}
        </button>
      ) : (
        <div className="border-2 border-ink bg-white p-2 space-y-2" data-testid="meter-confirm">
          <label className="block text-sm font-bold">Meter number on the meter face
            <input className="mt-1 w-full border-2 border-ink p-2 text-2xl font-mono tracking-wider" inputMode="text" autoCapitalize="characters" value={meter} onChange={(e) => setMeter(e.target.value)} data-testid="meter-input" />
          </label>
          <label className="block text-xs">NMI (only if it differs or is missing)
            <input className="mt-1 w-full border border-ink p-1 font-mono" value={nmi} onChange={(e) => setNmi(e.target.value)} data-testid="meter-nmi" />
          </label>
          <input ref={file} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && takePhoto(e.target.files[0])} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="tap border-2 border-ink font-bold" onClick={() => file.current?.click()} data-testid="meter-photo">{photo ? "📷 Retake photo" : "📷 Photo of the meter"}</button>
            <button type="button" className="tap bg-sun border-2 border-ink font-bold disabled:opacity-50" disabled={busy || meter.trim().length < 5} onClick={save} data-testid="meter-save">Save</button>
          </div>
        </div>
      )}
      {msg && <p className="text-sm font-bold" data-testid="meter-msg">{msg}</p>}
    </div>
  );
}
