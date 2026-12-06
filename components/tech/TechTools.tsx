"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { discardItem, enqueue, outboxBlob, retryItem, useOutbox } from "@/lib/client/outbox";
import { compressToBlob, quickFix } from "@/lib/client/photo-blob";
import { cachedList, canUse, perthDayHm, perthHm, useMyOpen, type TechState } from "@/lib/client/tech";
import type { OutboxItem } from "@/lib/tech/outbox-logic";

export type TechJob = { uuid: string; jobNumber: string; address: string; companyName?: string; contact?: { name?: string; phone?: string } };
export type TechAtt = { uuid: string; name: string; fileType?: string; timestamp?: string; kind?: "image" | "pdf" | "other" };
export type TechNote = { uuid: string; note: string; createDate?: string };

const KIND_LABEL: Record<string, string> = { checkin: "Check in", checkout: "Check out", photo: "Photo", note: "Note", materials: "Materials", complete: "Complete job" };

/** Banner when the office hasn't switched the tech tools on for this job (or the login isn't linked). */
export function NotEnabled({ state }: { state: TechState | null }) {
  if (!state) return null;
  if (!state.linked) return <p className="mt-3 p-3 border-2 border-danger bg-white text-sm font-bold" data-testid="tech-not-linked">{state.linkError}</p>;
  const off = Object.values(state.modes).every((m) => m === "not-enabled" || m === "off");
  if (!off) return null;
  return (
    <p className="mt-3 p-3 border-2 border-ink bg-sun-tint text-sm" data-testid="tech-not-enabled">
      <b>Check in, photos, notes, materials and completing aren&apos;t switched on in the app for this job yet.</b> Keep using the ServiceM8 app for those on this job. Everything else in the app works as normal.
    </p>
  );
}

/** Check in / out, Navigate, Call. Check-in writes a ServiceM8 job activity (actual times) for the signed-in tech. */
export function CheckInBar({ job, state, onChanged }: { job: TechJob; state: TechState | null; onChanged?: () => void }) {
  const open = useMyOpen(state);
  const here = open.find((o) => o.jobUuid === job.uuid);
  const elsewhere = open.find((o) => o.jobUuid !== job.uuid);
  const [busy, setBusy] = useState(false);
  const usable = canUse(state, "checkin");
  const dest = state?.job.lat && state?.job.lng ? `${state.job.lat},${state.job.lng}` : job.address;
  const nav = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest || "")}`;
  const phone = (job.contact?.phone || "").replace(/[^0-9+]/g, "");

  async function checkIn() {
    if (elsewhere && !confirm(`You're checked in at job ${elsewhere.jobNumber}. Check out there and check in here?`)) return;
    setBusy(true);
    const navStart = Number(localStorage.getItem(`nav:${job.uuid}`) || 0);
    const travelSec = navStart && Date.now() - navStart < 3 * 3600_000 ? Math.round((Date.now() - navStart) / 1000) : undefined;
    await enqueue({ kind: "checkin", jobUuid: job.uuid, jobNumber: job.jobNumber, label: `Check in, job ${job.jobNumber}`, body: { travelSec } });
    localStorage.removeItem(`nav:${job.uuid}`);
    setBusy(false);
    onChanged?.();
  }
  async function checkOut() {
    if (!here) return;
    setBusy(true);
    await enqueue({ kind: "checkout", jobUuid: job.uuid, jobNumber: job.jobNumber, label: `Check out, job ${job.jobNumber}`, body: { checkinClientId: here.clientId } });
    setBusy(false);
    onChanged?.();
  }

  return (
    <section className="mt-3" data-testid="checkin-bar">
      <div className="grid grid-cols-2 gap-2">
        <a href={nav} target="_blank" rel="noreferrer" onClick={() => localStorage.setItem(`nav:${job.uuid}`, String(Date.now()))} className="tap border-2 border-ink bg-white grid place-items-center font-bold" data-testid="tech-navigate">🧭 Navigate</a>
        {phone ? (
          <a href={`tel:${phone}`} className="tap border-2 border-ink bg-white grid place-items-center font-bold" data-testid="tech-call">📞 Call {job.contact?.name ? job.contact.name.split(" ")[0] : "customer"}</a>
        ) : (
          <span className="tap border-2 border-line text-muted grid place-items-center font-bold">📞 No phone on job</span>
        )}
      </div>
      {usable && (
        <div className="mt-2">
          {here?.fromServiceM8 && <p className="text-xs font-bold mb-1" data-testid="tech-from-sm8">Checked in from ServiceM8 at {perthHm(here.startAt)}. Same check-in, shown here.</p>}
          {here ? (
            <button type="button" disabled={busy} onClick={checkOut} className="tap w-full bg-danger text-white font-bold text-lg border-2 border-ink" data-testid="tech-checkout">
              ⏹ Check out <span className="font-normal text-sm">(on site since {perthHm(here.startAt)}{here.pending ? ", syncing" : ""})</span>
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={checkIn} className="tap w-full bg-ok text-white font-bold text-lg border-2 border-ink" data-testid="tech-checkin">
              ▶ Check in{elsewhere ? ` (checks you out of ${elsewhere.jobNumber})` : ""}
            </button>
          )}
        </div>
      )}
      {(state?.elsewhere || []).map((e) => (
        <p key={e.jobUuid} className="mt-2 p-2 border-2 border-ink bg-sun-tint text-sm" data-testid="tech-open-elsewhere">ServiceM8 shows you still checked in at job {e.jobNumber} since {perthDayHm(e.startAt)}. Check out of that one in the ServiceM8 app.</p>
      ))}
      {canUse(state, "onmyway") && !here && <OnMyWay job={job} state={state} />}
    </section>
  );
}

const ETAS = [10, 15, 20, 30, 45, 60];
type OmwPreview = { jobNumber: string; eta: number; to: string; contactName: string; message: string; template: string; chars: number; blocked: string; dryRun: boolean; dryRunReason: string; sentRecently: string | null };

/**
 * "On my way" SMS to the job contact through ServiceM8's own SMS (lands in the job diary). Tech-initiated only:
 * tap → pick ETA → see the exact message and number → confirm. Never queued offline, never automatic.
 */
export function OnMyWay({ job, state }: { job: TechJob; state: TechState | null }) {
  const [open, setOpen] = useState(false);
  const [eta, setEta] = useState(20);
  const [p, setP] = useState<OmwPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [clientId, setClientId] = useState("");
  async function preview(e: number) {
    setErr("");
    setP(null);
    const r = await fetch("/api/tech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "onmyway-preview", jobUuid: job.uuid, eta: e }) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) return setErr(r ? d.error || "Couldn't build the message." : "No signal. Call the customer instead.");
    setP(d as OmwPreview);
  }
  async function openSheet() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return setErr("No signal. The SMS can't be queued for later (the ETA would be wrong). Call the customer instead.");
    setOpen(true);
    setMsg("");
    setClientId(`omw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
    await preview(eta);
  }
  async function send(again = false) {
    if (!p) return;
    setBusy(true);
    setErr("");
    const r = await fetch("/api/tech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "onmyway", clientId: again ? `${clientId}-again` : clientId, jobUuid: job.uuid, eta: p.eta, message: p.message, confirmed: true, again }) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? d.error || "Not sent." : "No signal. Not sent. Call the customer instead.");
    if (d.sentRecently && !again) {
      if (confirm(String(d.conflict))) return send(true);
      return;
    }
    if (d.conflict) return setErr(String(d.conflict));
    setMsg(d.sent ? `Sent to ${d.to} through ServiceM8. It's in the job diary.` : `Dry run: nothing was sent. ${d.reason || ""}`);
  }
  return (
    <div className="mt-2">
      <button type="button" onClick={openSheet} className="tap w-full border-2 border-ink bg-sun font-bold" data-testid="tech-onmyway">🚐 Alert customer: on my way</button>
      {err && !open && <p className="text-sm text-danger font-bold mt-1">{err}</p>}
      {open && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-end" role="dialog" aria-modal="true" data-testid="omw-sheet">
          <div className="w-full max-w-lg mx-auto bg-white border-t-4 border-ink p-4 space-y-3">
            <p className="font-bold text-lg">Text the customer you&apos;re on the way?</p>
            <div>
              <p className="text-sm font-bold">ETA</p>
              <div className="grid grid-cols-6 gap-1 mt-1">
                {ETAS.map((e) => (
                  <button key={e} type="button" onClick={() => (setEta(e), preview(e))} className={`py-2 border-2 border-ink text-sm font-bold ${eta === e ? "bg-ink text-sun" : "bg-white"}`} data-testid={`omw-eta-${e}`}>{e}m</button>
                ))}
              </div>
            </div>
            {!p && !err && <p className="text-sm">Building the message…</p>}
            {p && (
              <>
                <p className="text-sm">To: <b data-testid="omw-to">{p.contactName || "Job contact"}{p.to ? ` · ${p.to}` : ""}</b></p>
                <p className="text-sm bg-surface border border-line p-3 whitespace-pre-wrap" data-testid="omw-message">{p.message}</p>
                <p className="text-xs text-muted">Sent by ServiceM8 from the business account and logged in the job diary. {p.chars > 153 ? "Over 153 characters: uses 2 SMS credits." : ""}</p>
                {p.blocked && <p className="text-sm text-danger font-bold" data-testid="omw-blocked">{p.blocked}</p>}
                {p.dryRun && <p className="text-sm font-bold bg-sun-tint p-2 border-2 border-ink" data-testid="omw-dryrun">Dry run: {p.dryRunReason}</p>}
              </>
            )}
            {err && <p className="text-sm text-danger font-bold">{err}</p>}
            {msg && <p className="text-sm font-bold p-2 border-2 border-ink bg-white" data-testid="omw-result">{msg}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setOpen(false)} className="tap border-2 border-ink bg-white font-bold" data-testid="omw-cancel">{msg ? "Close" : "Cancel"}</button>
              {!msg && <button type="button" disabled={!p || !!p.blocked || busy} onClick={() => send()} className="tap border-2 border-ink bg-ok text-white font-bold disabled:opacity-50" data-testid="omw-confirm">{p?.dryRun ? "Confirm (dry run)" : "Confirm & send SMS"}</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** What's waiting to sync for this job, with Retry / Discard for anything that failed. */
export function JobOutbox({ jobUuid }: { jobUuid: string }) {
  const { items, done } = useOutbox(jobUuid);
  const conflicts = done.filter((d) => d.result && typeof d.result.conflict === "string" && Date.now() - Date.parse(d.at) < 6 * 3600_000);
  if (!items.length && !conflicts.length) return null;
  return (
    <section className="mt-3 border-2 border-ink bg-white p-3 text-sm" data-testid="job-outbox">
      {items.length > 0 && <p className="font-bold">Waiting to send to ServiceM8 ({items.length})</p>}
      <ul className="mt-1 space-y-1">
        {items.map((i) => (
          <li key={i.clientId} className="flex items-center justify-between gap-2">
            <span className={i.state === "failed" ? "text-danger font-bold" : ""}>{KIND_LABEL[i.kind] || i.kind} · {perthHm(i.at)}{i.state === "failed" ? `: ${i.error}` : i.attempts ? " · retrying" : ""}</span>
            {i.state === "failed" && (
              <span className="flex gap-1 shrink-0">
                <button type="button" className="px-2 py-1 border-2 border-ink font-bold" onClick={() => retryItem(i.clientId)}>Retry</button>
                <button type="button" className="px-2 py-1 border-2 border-danger text-danger font-bold" onClick={() => confirm("Throw this away? It won't reach ServiceM8.") && discardItem(i.clientId)}>Discard</button>
              </span>
            )}
          </li>
        ))}
        {conflicts.map((d) => (
          <li key={d.clientId} className="text-alert font-bold" data-testid="tech-conflict">⚠ {KIND_LABEL[d.kind] || d.kind}: {String(d.result.conflict)}</li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Documents ----------

const DOC_GROUPS: [string, RegExp][] = [
  ["Proposal / quote / contract", /propos|quote|contract|agreement|accept/i],
  ["Prelim / approvals", /prelim|approval|western power|synergy|horizon|application|connection|enotice|esc|noc/i],
  ["SLD / design / layout", /sld|single.?line|diagram|design|layout|pylon|plan|schematic/i],
  ["Bills / meter", /bill|account|meter|invoice|statement/i],
  ["Datasheets / manuals", /datasheet|manual|spec|warranty|cert/i],
  ["Test sheets / forms (app)", /take.?5|test.?sheet|commission|report|checklist|swms|variation|sign.?off/i],
];
export function docGroup(name: string): string {
  return DOC_GROUPS.find(([, re]) => re.test(name))?.[0] || "Other documents";
}

export function DocumentsTab({ jobUuid, attachments }: { jobUuid: string; attachments: TechAtt[] }) {
  const docs = attachments.filter((a) => a.kind !== "image");
  const photos = attachments.filter((a) => a.kind === "image");
  const [cached, setCached] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState("");
  const url = (a: TechAtt) => `/api/jobs/${jobUuid}/attachment/${a.uuid}`;
  async function check() {
    try {
      const c = await caches.open("infinity-data-v1");
      const out: Record<string, boolean> = {};
      for (const a of attachments) out[a.uuid] = !!(await c.match(new URL(url(a), location.origin).toString()));
      setCached(out);
    } catch {
      /* no cache API */
    }
  }
  useEffect(() => {
    void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachments.length]);
  async function saveAll() {
    let n = 0;
    for (const a of attachments) {
      setSaving(`Saving ${++n} of ${attachments.length}…`);
      await fetch(url(a)).catch(() => undefined);
    }
    setSaving("");
    await check();
  }
  const grouped = useMemo(() => {
    const m = new Map<string, TechAtt[]>();
    for (const d of docs) m.set(docGroup(d.name), [...(m.get(docGroup(d.name)) || []), d]);
    return [...m.entries()].sort((a, b) => (a[0] === "Other documents" ? 1 : b[0] === "Other documents" ? -1 : a[0].localeCompare(b[0])));
  }, [docs]);
  const savedCount = attachments.filter((a) => cached[a.uuid]).length;
  return (
    <section className="mt-4" data-testid="docs-tab">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm">{docs.length} document(s), {photos.length} photo(s) on the ServiceM8 job · <b>{savedCount}</b> saved on this phone</p>
        <button type="button" onClick={saveAll} disabled={!!saving} className="px-3 py-2 border-2 border-ink bg-sun font-bold text-sm shrink-0" data-testid="docs-save-all">{saving || "⬇ Save all offline"}</button>
      </div>
      {grouped.map(([g, list]) => (
        <div key={g} className="mt-3">
          <h3 className="font-bold">{g}</h3>
          <ul className="mt-1 space-y-1">
            {list.map((d) => (
              <li key={d.uuid}>
                <a href={url(d)} target="_blank" rel="noreferrer" data-doc-title={d.name} className="flex items-center justify-between gap-2 bg-white border-2 border-ink p-3" data-testid="doc-row">
                  <span className="min-w-0">
                    <span className="block font-bold truncate">📄 {d.name}</span>
                    <span className="block text-xs text-muted">{(d.fileType || "").replace(".", "").toUpperCase()}{d.timestamp ? ` · ${d.timestamp.slice(0, 10).split("-").reverse().join("/")}` : ""}</span>
                  </span>
                  <span className={`text-xs font-bold shrink-0 ${cached[d.uuid] ? "text-ok" : "text-muted"}`}>{cached[d.uuid] ? "✓ offline" : "online"}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {docs.length === 0 && <p className="mt-3 text-sm text-muted">No documents on this job in ServiceM8.</p>}
      {photos.length > 0 && (
        <>
          <h3 className="mt-4 font-bold">Photos ({photos.length})</h3>
          <div className="mt-1 grid grid-cols-4 gap-1">
            {photos.map((p) => (
              <a key={p.uuid} href={url(p)} target="_blank" rel="noreferrer" className="relative">
                <img src={url(p)} alt={p.name} loading="lazy" decoding="async" className="aspect-square w-full object-cover border border-ink" />
                {cached[p.uuid] && <span className="absolute bottom-0 right-0 bg-ok text-white text-[10px] px-1">✓</span>}
              </a>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

// ---------- Photos ----------

function PendingThumb({ item }: { item: OutboxItem }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let u = "";
    outboxBlob(item.clientId).then((b) => {
      if (b && b.type.startsWith("image/")) setSrc((u = URL.createObjectURL(b)));
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [item.clientId]);
  return (
    <div className="relative">
      {src ? <img src={src} alt="Waiting to upload" className="aspect-square w-full object-cover border-2 border-sun" /> : <div className="aspect-square w-full border-2 border-sun grid place-items-center text-xs">🎬</div>}
      <span className={`absolute bottom-0 inset-x-0 text-[10px] text-center font-bold ${item.state === "failed" ? "bg-danger text-white" : "bg-sun"}`}>{item.state === "failed" ? "failed" : "uploading"}</span>
    </div>
  );
}

export function PhotosTab({ job, state, attachments }: { job: TechJob; state: TechState | null; attachments: TechAtt[] }) {
  const { items } = useOutbox(job.uuid);
  const pending = items.filter((i) => i.kind === "photo");
  const camRef = useRef<HTMLInputElement>(null);
  const libRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const usable = canUse(state, "photos");
  const photos = attachments.filter((a) => a.kind === "image");

  async function add(files: FileList | null, source: "camera" | "library") {
    if (!files?.length) return;
    const list = [...files];
    setMsg(`Preparing ${list.length} photo(s)…`);
    const fix = await quickFix();
    let n = 0;
    for (const f of list) {
      try {
        const isVideo = f.type.startsWith("video/");
        if (isVideo && f.size > 30 * 1024 * 1024) {
          setMsg(`${f.name}: videos over 30 MB can't be sent from the app.`);
          continue;
        }
        const blob = isVideo ? f : await compressToBlob(f);
        await enqueue({ kind: "photo", jobUuid: job.uuid, jobNumber: job.jobNumber, label: `Photo, job ${job.jobNumber}`, body: { source: isVideo ? "video" : source, lat: fix?.lat ?? "", lng: fix?.lng ?? "" }, blob });
        n++;
        setMsg(`Queued ${n} of ${list.length}…`);
      } catch (e) {
        setMsg((e as Error).message);
      }
    }
    setMsg(n ? `${n} photo(s) queued. They upload to the ServiceM8 job in the background, even after you lose signal.` : msg);
    if (camRef.current) camRef.current.value = "";
    if (libRef.current) libRef.current.value = "";
  }

  return (
    <section className="mt-4" data-testid="photos-tab">
      {usable ? (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => camRef.current?.click()} className="tap bg-ink text-sun font-bold border-2 border-ink" data-testid="photo-camera">📷 Take photo</button>
          <button type="button" onClick={() => libRef.current?.click()} className="tap bg-white font-bold border-2 border-ink" data-testid="photo-library">🖼 From library</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" data-testid="photo-camera-input" onChange={(e) => add(e.target.files, "camera")} />
          <input ref={libRef} type="file" accept="image/*,video/mp4,video/quicktime" multiple className="hidden" data-testid="photo-library-input" onChange={(e) => add(e.target.files, "library")} />
        </div>
      ) : (
        <p className="text-sm text-muted">Adding photos from the app isn&apos;t switched on for this job yet.</p>
      )}
      {msg && <p className="mt-2 text-sm font-bold" data-testid="photo-msg">{msg}</p>}
      {pending.length > 0 && (
        <>
          <h3 className="mt-3 font-bold">Uploading ({pending.length})</h3>
          <div className="mt-1 grid grid-cols-4 gap-1" data-testid="photo-pending">
            {pending.map((p) => <PendingThumb key={p.clientId} item={p} />)}
          </div>
        </>
      )}
      <h3 className="mt-3 font-bold">On the ServiceM8 job ({photos.length})</h3>
      <div className="mt-1 grid grid-cols-4 gap-1">
        {photos.map((p) => (
          <a key={p.uuid} href={`/api/jobs/${job.uuid}/attachment/${p.uuid}`} target="_blank" rel="noreferrer">
            <img src={`/api/jobs/${job.uuid}/attachment/${p.uuid}`} alt={p.name} loading="lazy" decoding="async" className="aspect-square w-full object-cover border border-ink" />
          </a>
        ))}
      </div>
      {photos.length === 0 && <p className="text-sm text-muted">No photos yet.</p>}
    </section>
  );
}

// ---------- Notes ----------

type Staff = { name: string; handle: string };

export function NotesTab({ job, state, notes }: { job: TechJob; state: TechState | null; notes: TechNote[] }) {
  const { items } = useOutbox(job.uuid);
  const pending = items.filter((i) => i.kind === "note");
  const [text, setText] = useState("");
  const [action, setAction] = useState(false);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [picker, setPicker] = useState(false);
  const [sent, setSent] = useState("");
  const usable = canUse(state, "notes");
  useEffect(() => {
    if (usable) cachedList<Staff>("staff").then(setStaff);
  }, [usable]);
  const word = text.match(/@([A-Za-z]*)$/)?.[1];
  const suggestions = word != null ? staff.filter((s) => s.handle.toLowerCase().startsWith(`@${word.toLowerCase()}`) || s.name.toLowerCase().includes(word.toLowerCase())).slice(0, 6) : [];
  const insert = (h: string) => {
    setText((t) => (t.match(/@[A-Za-z]*$/) ? t.replace(/@[A-Za-z]*$/, `${h} `) : `${t}${t && !t.endsWith(" ") ? " " : ""}${h} `));
    setPicker(false);
  };
  async function send() {
    const t = text.trim();
    if (!t) return;
    await enqueue({ kind: "note", jobUuid: job.uuid, jobNumber: job.jobNumber, label: `Note, job ${job.jobNumber}`, body: { text: t, actionRequired: action } });
    setText("");
    setAction(false);
    setSent("Note queued. It goes on the ServiceM8 job diary with your name.");
  }
  const sorted = [...notes].sort((a, b) => String(b.createDate || "").localeCompare(String(a.createDate || "")));
  const pretty = (s: string) => s.split(/(@[A-Za-z0-9'-]+)/g).map((part, i) => (part.startsWith("@") ? <b key={i} className="text-sun-deep">{part}</b> : part));
  return (
    <section className="mt-4" data-testid="notes-tab">
      {usable ? (
        <div className="border-2 border-ink bg-white p-3">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={4000} placeholder="Note for the office. Type @ to mention someone." className="w-full border-2 border-line p-2 text-base" data-testid="note-text" />
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1" data-testid="mention-suggest">
              {suggestions.map((s) => <button key={s.handle} type="button" onClick={() => insert(s.handle)} className="px-2 py-1 border-2 border-ink bg-sun text-sm font-bold">{s.name}</button>)}
            </div>
          )}
          <div className="mt-2 flex items-center justify-between gap-2">
            <button type="button" onClick={() => setPicker(!picker)} className="px-3 py-2 border-2 border-ink font-bold" data-testid="mention-btn">@ Mention</button>
            <label className="flex items-center gap-2 text-sm font-bold">
              <input type="checkbox" checked={action} onChange={(e) => setAction(e.target.checked)} className="w-5 h-5" data-testid="note-action" /> Action required
            </label>
          </div>
          {picker && (
            <ul className="mt-2 max-h-48 overflow-y-auto border border-line" data-testid="mention-list">
              {staff.map((s) => <li key={s.handle}><button type="button" className="w-full text-left p-2 border-b border-line" onClick={() => insert(s.handle)}>{s.name} <span className="text-muted text-xs">{s.handle}</span></button></li>)}
              {staff.length === 0 && <li className="p-2 text-sm text-muted">Staff list not downloaded yet.</li>}
            </ul>
          )}
          <button type="button" onClick={send} disabled={!text.trim()} className="tap mt-2 w-full bg-ink text-sun font-bold disabled:opacity-50" data-testid="note-send">Add note to ServiceM8</button>
          {sent && <p className="mt-1 text-sm" data-testid="note-sent">{sent}</p>}
        </div>
      ) : (
        <p className="text-sm text-muted">Adding notes from the app isn&apos;t switched on for this job yet.</p>
      )}
      <ul className="mt-3 space-y-2">
        {pending.map((p) => (
          <li key={p.clientId} className="text-sm bg-sun-tint border-2 border-sun p-3 whitespace-pre-wrap" data-testid="note-pending">
            <span className="text-xs font-bold block">{p.state === "failed" ? `Failed: ${p.error}` : "Sending…"}{p.body.actionRequired ? " · Action required" : ""}</span>
            {pretty(String(p.body.text || ""))}
          </li>
        ))}
        {sorted.map((n) => (
          <li key={n.uuid} className="text-sm bg-white border border-line p-3 whitespace-pre-wrap">
            {n.createDate && <span className="text-xs text-muted block">{/T|Z$/.test(n.createDate) ? perthDayHm(n.createDate) : n.createDate.slice(0, 16)}</span>}
            {pretty(n.note)}
          </li>
        ))}
        {sorted.length + pending.length === 0 && <li className="text-sm text-muted">No notes on this job.</li>}
      </ul>
    </section>
  );
}

// ---------- Materials ----------

type CatItem = { uuid: string; name: string; code: string };

export function MaterialsTab({ job, state }: { job: TechJob; state: TechState | null }) {
  const { items } = useOutbox(job.uuid);
  const pending = items.filter((i) => i.kind === "materials");
  const [cat, setCat] = useState<CatItem[]>([]);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<{ item: CatItem; qty: number }[]>([]);
  const [msg, setMsg] = useState("");
  const usable = canUse(state, "materials");
  useEffect(() => {
    if (usable) cachedList<CatItem>("catalogue").then(setCat);
  }, [usable]);
  const hits = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return cat.filter((c) => words.every((w) => `${c.name} ${c.code}`.toLowerCase().includes(w))).slice(0, 25);
  }, [q, cat]);
  const addItem = (item: CatItem) => {
    setCart((c) => (c.some((x) => x.item.uuid === item.uuid) ? c.map((x) => (x.item.uuid === item.uuid ? { ...x, qty: x.qty + 1 } : x)) : [...c, { item, qty: 1 }]));
    setQ("");
  };
  const setQty = (uuid: string, qty: number) => setCart((c) => c.map((x) => (x.item.uuid === uuid ? { ...x, qty: Math.max(0, Math.round(qty * 100) / 100) } : x)).filter((x) => x.qty > 0));
  async function submit() {
    if (!cart.length) return;
    await enqueue({ kind: "materials", jobUuid: job.uuid, jobNumber: job.jobNumber, label: `Materials, job ${job.jobNumber}`, body: { lines: cart.map((c) => ({ materialUuid: c.item.uuid, qty: c.qty, name: c.item.name })) } });
    setCart([]);
    setMsg("Queued. Added to the ServiceM8 job and taken off your van stock.");
  }
  return (
    <section className="mt-4" data-testid="materials-tab">
      {usable ? (
        <div className="border-2 border-ink bg-white p-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the ServiceM8 materials list" className="w-full border-2 border-line p-2 text-base" data-testid="mat-search" />
          {hits.length > 0 && (
            <ul className="mt-1 max-h-64 overflow-y-auto border border-line" data-testid="mat-hits">
              {hits.map((h) => (
                <li key={h.uuid}><button type="button" className="w-full text-left p-2 border-b border-line" onClick={() => addItem(h)}>{h.name}{h.code ? <span className="text-muted text-xs"> · {h.code}</span> : null}</button></li>
              ))}
            </ul>
          )}
          {q && !hits.length && <p className="text-sm text-muted mt-1">{cat.length ? "Nothing matches." : "Materials list not downloaded yet (needs signal once)."}</p>}
          {cart.length > 0 && (
            <ul className="mt-3 space-y-2" data-testid="mat-cart">
              {cart.map((c) => (
                <li key={c.item.uuid} className="flex items-center gap-2">
                  <span className="flex-1 text-sm font-bold">{c.item.name}</span>
                  <button type="button" className="w-10 h-10 border-2 border-ink font-bold" onClick={() => setQty(c.item.uuid, c.qty - 1)}>−</button>
                  <input type="number" inputMode="decimal" value={c.qty} onChange={(e) => setQty(c.item.uuid, Number(e.target.value))} className="w-16 h-10 border-2 border-ink text-center" />
                  <button type="button" className="w-10 h-10 border-2 border-ink font-bold" onClick={() => setQty(c.item.uuid, c.qty + 1)}>+</button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={submit} disabled={!cart.length} className="tap mt-3 w-full bg-ink text-sun font-bold disabled:opacity-50" data-testid="mat-submit">Add {cart.length || ""} item(s) to the job</button>
          {msg && <p className="mt-1 text-sm" data-testid="mat-msg">{msg}</p>}
        </div>
      ) : (
        <p className="text-sm text-muted">Adding materials from the app isn&apos;t switched on for this job yet.</p>
      )}
      {pending.map((p) => (
        <p key={p.clientId} className="mt-2 text-sm bg-sun-tint border-2 border-sun p-2">{p.state === "failed" ? `Failed: ${p.error}` : "Sending…"} {((p.body.lines as { name?: string; qty: number }[]) || []).map((l) => `${l.qty} × ${l.name}`).join(", ")}</p>
      ))}
      <h3 className="mt-4 font-bold">Already on the job</h3>
      <ul className="mt-1 text-sm space-y-1" data-testid="mat-on-job">
        {(state?.materials || []).map((m, i) => <li key={i} className="bg-white border border-line p-2">{m.qty} × {m.name}</li>)}
        {!(state?.materials || []).length && <li className="text-muted">None yet.</li>}
      </ul>
    </section>
  );
}

/** Small "complete job" call to action at the bottom of the job tabs. */
export function CompleteLink({ job, state }: { job: TechJob; state: TechState | null }) {
  if (!canUse(state, "complete")) return null;
  if (state?.job.status !== "Work Order") return <p className="mt-4 text-sm font-bold" data-testid="job-status-note">ServiceM8 status: {state?.job.status}</p>;
  return <Link href={`/jobs/${job.uuid}/complete`} className="mt-4 tap grid place-items-center bg-ok text-white font-bold text-lg border-2 border-ink" data-testid="tech-complete-link">✔ Complete job</Link>;
}

export function CheckinHistory({ state }: { state: TechState | null }) {
  if (!state?.history.length) return null;
  return (
    <ul className="mt-2 text-xs text-muted" data-testid="checkin-history">
      {state.history.slice(0, 5).map((h, i) => <li key={i}>On site {perthDayHm(h.startAt)} → {h.endAt ? perthHm(h.endAt) : "still checked in"}{h.closedBy === "servicem8" ? " (set in ServiceM8)" : ""}</li>)}
    </ul>
  );
}
