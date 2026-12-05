"use client";

import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api, postJson } from "@/lib/client/fetch";
import { compressPhoto } from "@/lib/client/image";
import { perthDay } from "@/lib/timesheets/time";

type Leave = { id: number; type: string; startDay: string; endDay: string; partDay: boolean; hours: number | null; note: string; status: string; decisionNote: string | null; hasCertificate: boolean };
const TYPES = [
  { key: "sick", label: "Sick", hint: "Approved straight away. The office is told." },
  { key: "annual", label: "Annual", hint: "Needs approval." },
  { key: "personal", label: "Personal/Carer's", hint: "Needs approval. Add a short note." },
  { key: "unpaid", label: "Unpaid", hint: "Needs approval." },
];
const LABEL: Record<string, string> = { sick: "Sick", annual: "Annual", personal: "Personal/Carer's", unpaid: "Unpaid" };
const STATUS_TONE: Record<string, string> = { approved: "text-ok", pending: "text-amber-700", declined: "text-danger", cancelled: "text-black/50" };

export default function LeavePage() {
  const today = perthDay();
  const [type, setType] = useState("");
  const [startDay, setStartDay] = useState(today);
  const [endDay, setEndDay] = useState(today);
  const [partDay, setPartDay] = useState(false);
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const [cert, setCert] = useState<{ mime: string; base64: string } | null>(null);
  const [certName, setCertName] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [mine, setMine] = useState<Leave[]>([]);

  const load = () => api<{ leave: Leave[] }>("/api/time/leave").then((r) => r.ok && setMine(r.data.leave || []));
  useEffect(() => {
    load();
  }, []);

  async function submit() {
    const errs: Record<string, string> = {};
    if (!type) errs.type = "Pick a leave type.";
    if (!startDay) errs.startDay = "Pick the first day.";
    if (!endDay) errs.endDay = "Pick the last day.";
    if (startDay && endDay && endDay < startDay) errs.endDay = "The last day is before the first day.";
    if (partDay && startDay !== endDay) errs.partDay = "Part days are for a single day.";
    if (partDay && !(Number(hours) >= 0.5)) errs.hours = "How many hours off?";
    if (type === "personal" && !note.trim()) errs.note = "Add a short note (who you are caring for or why).";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const r = await postJson("/api/time/leave", { type, startDay, endDay, partDay, hours: partDay ? Number(hours) : null, note, certificate: type === "sick" ? cert : null });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.data.issues || { form: r.data.error || "Could not send. Check your signal and try again." });
      return;
    }
    setDone(type === "sick" ? "Sick leave recorded and the office has been told. Get well soon." : "Request sent. You'll get a notification when it's approved or declined.");
    setType("");
    setNote("");
    setCert(null);
    setCertName("");
    setPartDay(false);
    setHours("");
    load();
  }

  async function cancelLeave(id: number) {
    if (!confirm("Cancel this leave?")) return;
    const r = await api(`/api/time/leave/${id}`, { method: "DELETE" });
    if (!r.ok) alert(r.data.error || "Could not cancel.");
    load();
  }

  const box = (k: string) => `mt-1 w-full text-lg border-2 px-3 py-3 ${errors[k] ? "border-danger bg-red-50" : "border-ink bg-white"}`;
  const err = (k: string) => errors[k] && <span className="block text-danger font-bold text-sm mt-1" role="alert" data-testid={`err-${k}`}>{errors[k]}</span>;

  return (
    <>
      <Header title="LEAVE" back="/time" />
      <main className="max-w-xl mx-auto p-4 pb-28">
        <h1 className="text-2xl font-bold">Request leave</h1>
        <div className="mt-3">
          <p className="font-bold">Type <span className="text-danger">*</span></p>
          <div className={`grid grid-cols-2 gap-2 mt-1 ${errors.type ? "p-1 border-2 border-danger bg-red-50" : ""}`}>
            {TYPES.map((t) => (
              <button key={t.key} type="button" className={`tap font-bold border-2 border-ink ${type === t.key ? (t.key === "sick" ? "bg-danger text-white" : "bg-ink text-white") : "bg-white"}`} onClick={() => { setType(t.key); setErrors((x) => ({ ...x, type: "", note: "", certificate: "" })); }} data-testid={`type-${t.key}`}>
                {t.label}
              </button>
            ))}
          </div>
          {type && <p className="text-sm text-black/60 mt-1">{TYPES.find((t) => t.key === type)?.hint}</p>}
          {err("type")}
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <label className="block font-bold">
            First day <span className="text-danger">*</span>
            <input type="date" className={box("startDay")} value={startDay} onChange={(e) => { setStartDay(e.target.value); if (endDay < e.target.value) setEndDay(e.target.value); setErrors((x) => ({ ...x, startDay: "", endDay: "" })); }} data-testid="start-day" />
            {err("startDay")}
          </label>
          <label className="block font-bold">
            Last day <span className="text-danger">*</span>
            <input type="date" className={box("endDay")} value={endDay} onChange={(e) => { setEndDay(e.target.value); setErrors((x) => ({ ...x, endDay: "" })); }} data-testid="end-day" />
            {err("endDay")}
          </label>
        </div>
        <label className="flex items-center gap-3 mt-4 font-bold">
          <input type="checkbox" className="h-6 w-6" checked={partDay} onChange={(e) => setPartDay(e.target.checked)} data-testid="part-day" />
          Part day only
        </label>
        {err("partDay")}
        {partDay && (
          <label className="block mt-2 font-bold">
            Hours off <span className="text-danger">*</span>
            <input inputMode="decimal" className={box("hours")} value={hours} onChange={(e) => setHours(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="e.g. 3.5" data-testid="hours" />
            {err("hours")}
          </label>
        )}
        <label className="block mt-4 font-bold">
          Note {type === "personal" ? <span className="text-danger">*</span> : <span className="font-normal text-black/50">(optional)</span>}
          <textarea className={box("note")} rows={3} value={note} onChange={(e) => { setNote(e.target.value); setErrors((x) => ({ ...x, note: "" })); }} maxLength={500} data-testid="note" />
          {err("note")}
        </label>
        {type === "sick" && (
          <div className="mt-4">
            <p className="font-bold">Medical certificate <span className="font-normal text-black/50">(photo, if you have one)</span></p>
            <label className={`tap mt-1 grid place-items-center border-2 border-dashed font-bold ${errors.certificate ? "border-danger bg-red-50" : "border-ink bg-white"}`}>
              {certName ? `📎 ${certName}` : "Take or choose a photo"}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                data-testid="certificate"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    setCert(await compressPhoto(f));
                    setCertName(f.name || "photo");
                    setErrors((x) => ({ ...x, certificate: "" }));
                  } catch {
                    setErrors((x) => ({ ...x, certificate: "Could not read that photo. Try again." }));
                  }
                }}
              />
            </label>
            {err("certificate")}
          </div>
        )}
        {err("form")}
        {done && <p className="mt-4 border-l-4 border-ok bg-white p-3 font-bold" data-testid="leave-done">{done}</p>}
        <button type="button" disabled={busy} className="tap w-full h-16 mt-6 text-xl font-bold bg-ink text-white" onClick={submit} data-testid="leave-submit">
          {busy ? "Sending…" : type === "sick" ? "Record sick leave" : "Send request"}
        </button>

        <h2 className="text-xl font-bold mt-8">My leave</h2>
        {mine.length === 0 && <p className="text-sm text-black/60 mt-2">Nothing yet.</p>}
        {mine.map((l) => (
          <div key={l.id} className="bg-white border-l-4 border-ink p-3 mt-2 text-sm" data-testid="my-leave">
            <div className="flex justify-between gap-2">
              <b>{LABEL[l.type] || l.type}</b>
              <b className={STATUS_TONE[l.status] || ""}>{l.status}</b>
            </div>
            <p>{l.startDay}{l.endDay !== l.startDay ? ` to ${l.endDay}` : ""}{l.partDay ? ` · ${l.hours} h` : ""}{l.hasCertificate ? " · certificate attached" : ""}</p>
            {l.note && <p className="text-black/60">{l.note}</p>}
            {l.decisionNote && <p className="text-black/60">Office: {l.decisionNote}</p>}
            {(l.status === "pending" || (l.status === "approved" && l.type === "sick")) && l.endDay >= today && (
              <button type="button" className="mt-2 underline font-bold" onClick={() => cancelLeave(l.id)}>Cancel</button>
            )}
          </div>
        ))}
      </main>
    </>
  );
}
