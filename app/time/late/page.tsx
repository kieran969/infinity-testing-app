"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Header } from "@/components/Header";
import { api } from "@/lib/client/fetch";
import { clock, getGps } from "@/lib/client/time";
import { perthDay, perthTime } from "@/lib/timesheets/time";

/** Opened from the 7am / 6pm reminder: "You haven't checked in - what time did you start?" Saved as "entered late". */
function LateForm() {
  const params = useSearchParams();
  const router = useRouter();
  const kind = (params.get("kind") || "in") as "in" | "out" | "both";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get("day") || "") ? params.get("day")! : perthDay();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [breakMin, setBreakMin] = useState("");
  const [current, setCurrent] = useState<{ startAt: string | null; endAt: string | null } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");

  useEffect(() => {
    api<{ entry: { startAt: string | null; endAt: string | null } | null }>(`/api/time/today?day=${day}`).then((r) => r.ok && setCurrent(r.data.entry));
  }, [day]);

  const needStart = kind !== "out" && !current?.startAt;
  const needEnd = kind !== "in";

  async function save() {
    const errs: Record<string, string> = {};
    if (needStart && !/^\d{2}:\d{2}$/.test(start)) errs.start = "Enter the time you started.";
    if (needEnd && !/^\d{2}:\d{2}$/.test(end)) errs.end = "Enter the time you finished.";
    if (needStart && needEnd && start && end && end <= start) errs.end = "Finish must be after the start.";
    if (breakMin && (!/^\d+$/.test(breakMin) || Number(breakMin) > 240)) errs.breakMinutes = "Whole minutes, 0 to 240.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const { gps, note } = await getGps(6000);
    if (needStart) {
      const r = await clock({ action: "in", day, time: start, late: true, gps: null, gpsNote: "entered late (no location for a typed time)" });
      if (!r.ok) {
        setBusy(false);
        setErrors({ start: String(r.data?.error || "Could not save."), ...((r.data?.issues as Record<string, string>) || {}) });
        return;
      }
    }
    if (needEnd) {
      const r = await clock({ action: "out", day, time: end, late: true, gps, gpsNote: note, breakMinutes: breakMin ? Number(breakMin) : null });
      if (!r.ok) {
        setBusy(false);
        const issues = (r.data?.issues as Record<string, string>) || {};
        setErrors({ end: String(issues.time || issues.action || r.data?.error || "Could not save."), ...(issues.breakMinutes ? { breakMinutes: issues.breakMinutes } : {}) });
        return;
      }
    }
    setBusy(false);
    setDone("Saved. The office will see it marked 'entered late'.");
    setTimeout(() => router.push("/time"), 1800);
  }

  const title = kind === "in" ? "What time did you start?" : kind === "out" ? "What time did you finish?" : "What were your hours?";
  const box = (k: string) => `mt-1 w-full text-3xl font-bold border-2 px-3 py-3 ${errors[k] ? "border-danger bg-red-50" : "border-ink bg-white"}`;

  return (
    <main className="max-w-xl mx-auto p-4 pb-28">
      <p className="bg-sun/30 border-l-4 border-sun p-3 text-sm font-bold" data-testid="late-banner">
        {kind === "in" ? "You haven't checked in today." : kind === "out" ? "You haven't checked out yet." : "You didn't check in or out today."}
      </p>
      <h1 className="text-2xl font-bold mt-4">{title}</h1>
      <p className="text-sm text-black/60">{new Date(`${day}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })} · saved as "entered late"</p>
      {current?.startAt && kind !== "in" && <p className="mt-2 text-sm">Checked in at <b>{perthTime(current.startAt)}</b>.</p>}
      {needStart && (
        <label className="block mt-4 font-bold">
          Start time <span className="text-danger">*</span>
          <input type="time" className={box("start")} value={start} onChange={(e) => { setStart(e.target.value); setErrors((x) => ({ ...x, start: "" })); }} data-testid="late-start" />
          {errors.start && <span className="block text-danger font-bold text-sm mt-1" role="alert">{errors.start}</span>}
        </label>
      )}
      {needEnd && (
        <>
          <label className="block mt-4 font-bold">
            Finish time <span className="text-danger">*</span>
            <input type="time" className={box("end")} value={end} onChange={(e) => { setEnd(e.target.value); setErrors((x) => ({ ...x, end: "" })); }} data-testid="late-end" />
            {errors.end && <span className="block text-danger font-bold text-sm mt-1" role="alert">{errors.end}</span>}
          </label>
          <label className="block mt-4 font-bold">
            Breaks not already recorded (minutes, optional)
            <input inputMode="numeric" className={box("breakMinutes")} value={breakMin} onChange={(e) => setBreakMin(e.target.value.replace(/[^0-9]/g, ""))} placeholder="e.g. 30" />
            {errors.breakMinutes && <span className="block text-danger font-bold text-sm mt-1" role="alert">{errors.breakMinutes}</span>}
          </label>
        </>
      )}
      {!needStart && !needEnd && <p className="mt-4 font-bold">Already checked in. Nothing to add.</p>}
      {done && <p className="mt-4 border-l-4 border-ok bg-white p-3 font-bold">{done}</p>}
      <button type="button" disabled={busy || (!needStart && !needEnd)} className="tap w-full h-16 mt-6 text-xl font-bold bg-ink text-white" onClick={save} data-testid="late-save">
        {busy ? "Saving…" : "Save"}
      </button>
      <p className="mt-4 text-sm text-black/60">On leave or sick today? <Link className="underline font-bold" href="/time/leave">Request leave instead</Link>.</p>
    </main>
  );
}

export default function LatePage() {
  return (
    <>
      <Header title="ENTER TIME" back="/time" />
      <Suspense fallback={null}>
        <LateForm />
      </Suspense>
    </>
  );
}
