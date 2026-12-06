"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api } from "@/lib/client/fetch";
import { clock, getGps, timeQueue, type ClockAction } from "@/lib/client/time";
import { perthTime } from "@/lib/timesheets/time";

type Entry = { startAt: string | null; endAt: string | null; startLate: boolean; endLate: boolean; startGps: unknown; endGps: unknown; startGpsNote: string | null; endGpsNote: string | null; breaks: { start?: string; end?: string; minutes?: number }[]; edited: boolean };
type Leave = { id: number; type: string; startDay: string; endDay: string; status: string; partDay: boolean; hours: number | null };
type Today = { day: string; today: string; holiday: string | null; name: string; timesheet: boolean; entry: Entry | null; hours: number; breakMinutes: number; leave: Leave[] };

const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export default function TimePage() {
  const [data, setData] = useState<Today | null>(null);
  const [role, setRole] = useState("");
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [queued, setQueued] = useState(0);

  const load = useCallback(async () => {
    const r = await api<Today>("/api/time/today");
    if (r.ok) setData(r.data);
    else if (r.status !== 401) setError(r.data.error || "Could not load today. Check your signal.");
    setQueued((await timeQueue()).length);
  }, []);

  useEffect(() => {
    load();
    api<{ role: string }>("/api/me").then((r) => r.ok && setRole(r.data.role));
    const on = () => setTimeout(load, 1500);
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [load]);

  async function act(action: ClockAction) {
    setBusy(action);
    setError("");
    setNotice("");
    const needGps = action === "in" || action === "out";
    const { gps, note } = needGps ? await getGps() : { gps: null, note: null };
    const r = await clock({ action, gps, gpsNote: note });
    setBusy("");
    if (r.queued) {
      setNotice("No signal - saved on this phone with the real time. It will send by itself when you're back online.");
      setQueued((await timeQueue()).length);
      return;
    }
    if (!r.ok) {
      setError(String(r.data?.error || "That didn't save. Try again."));
      return;
    }
    if (needGps && !gps) setNotice(`Saved without location (${note}).`);
    else setNotice(action === "in" ? "Checked in." : action === "out" ? "Checked out." : action === "break-start" ? "Break started." : "Break ended.");
    load();
  }

  const e = data?.entry;
  const onBreak = !!e?.breaks?.some((b) => b.start && !b.end);
  const t = (iso: string | null) => (iso ? perthTime(iso) : "-");
  const upcoming = (data?.leave || []).filter((l) => l.endDay >= (data?.today || "") && ["approved", "pending"].includes(l.status));

  return (
    <>
      <Header title="TIMESHEET" />
      <main className="max-w-xl mx-auto p-4 pb-28">
        <p className="text-sm text-black/60">{data ? `${data.name}` : " "}</p>
        <h1 className="text-2xl font-bold">{data ? fmtDay(data.day) : "Today"}</h1>
        {data?.holiday && <p className="mt-2 bg-sun/30 border-l-4 border-sun p-2 font-bold">Public holiday: {data.holiday}</p>}
        {data && !data.timesheet && <p className="mt-3 bg-white border-l-4 border-ink p-3 text-sm">You're signed in as the office or an admin. Timesheets are for staff PINs. Use the Office view for everyone's hours.</p>}

        <section className="mt-4 bg-white border-2 border-ink p-4" data-testid="today-card">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-xs tracking-widest text-black/50">IN</p>
              <p className="text-2xl font-bold" data-testid="start-time">{t(e?.startAt || null)}</p>
              {e?.startLate && <p className="text-xs font-bold text-danger">entered late</p>}
            </div>
            <div>
              <p className="text-xs tracking-widest text-black/50">BREAKS</p>
              <p className="text-2xl font-bold">{data?.breakMinutes || 0}m</p>
              {onBreak && <p className="text-xs font-bold text-ok">on break</p>}
            </div>
            <div>
              <p className="text-xs tracking-widest text-black/50">OUT</p>
              <p className="text-2xl font-bold">{t(e?.endAt || null)}</p>
              {e?.endLate && <p className="text-xs font-bold text-danger">entered late</p>}
            </div>
          </div>
          <p className="mt-3 text-center text-sm">Worked so far: <b>{(data?.hours || 0).toFixed(2)} h</b></p>
          {(e?.startGpsNote || e?.endGpsNote) && <p className="text-xs text-black/60 text-center mt-1">{[e?.startGpsNote && `In: ${e.startGpsNote}`, e?.endGpsNote && `Out: ${e.endGpsNote}`].filter(Boolean).join(" · ")}</p>}
        </section>

        {error && <p className="mt-3 border-2 border-danger bg-red-50 text-danger font-bold p-3" role="alert" data-testid="time-error">{error}</p>}
        {notice && <p className="mt-3 border-l-4 border-ok bg-white p-3 font-bold" data-testid="time-notice">{notice}</p>}
        {queued > 0 && <p className="mt-3 bg-sun/30 p-3 text-sm font-bold">{queued} check in/out waiting on this phone to send.</p>}

        <div className="mt-4 grid gap-3">
          {!e?.startAt && (
            <button type="button" disabled={!!busy} className="tap h-20 text-2xl font-bold bg-ok text-white" onClick={() => act("in")} data-testid="check-in">
              {busy === "in" ? "Getting location…" : "Check in"}
            </button>
          )}
          {e?.startAt && !e?.endAt && (
            <>
              <button type="button" disabled={!!busy} className="tap h-14 font-bold border-2 border-ink bg-white" onClick={() => act(onBreak ? "break-end" : "break-start")} data-testid="break">
                {onBreak ? "End break" : "Start break (optional)"}
              </button>
              <button type="button" disabled={!!busy} className="tap h-20 text-2xl font-bold bg-ink text-white" onClick={() => act("out")} data-testid="check-out">
                {busy === "out" ? "Getting location…" : "Check out"}
              </button>
            </>
          )}
          {e?.endAt && <p className="text-center font-bold text-ok">Done for today. Thanks!</p>}
        </div>

        <div className="mt-6 grid gap-2">
          {!e?.startAt && <Link className="tap grid place-items-center border-2 border-ink bg-white font-bold" href={`/time/late?kind=in&day=${data?.day || ""}`}>Forgot to check in? Enter your start time</Link>}
          {e?.startAt && !e?.endAt && <Link className="tap grid place-items-center border-2 border-ink bg-white font-bold" href={`/time/late?kind=out&day=${data?.day || ""}`}>Forgot to check out? Enter your finish time</Link>}
          <Link className="tap grid place-items-center bg-sun font-bold" href="/time/leave" data-testid="leave-link">Request leave / call in sick</Link>
          {role === "admin" && <Link className="tap grid place-items-center bg-ink text-white font-bold" href="/admin">Office view (timesheets & leave)</Link>}
          <Link className="tap grid place-items-center border-2 border-ink bg-white font-bold" href="/jobs">Jobs & forms</Link>
          <Link className="tap grid place-items-center bg-ink text-sun font-bold text-lg min-h-14" href="/stock/used" data-testid="used-stock-button">➖ Used stock (mark it off)</Link>
          <Link className="tap grid place-items-center border-2 border-ink bg-white font-bold" href="/stock">My van: count, restock, stockout</Link>
          <Link className="tap grid place-items-center border-2 border-ink bg-white font-bold" href="/handbook">Handbook: how we do things</Link>
        </div>

        {upcoming.length > 0 && (
          <section className="mt-6">
            <h2 className="font-bold">Your leave</h2>
            {upcoming.map((l) => (
              <p key={l.id} className="bg-white p-2 mt-2 text-sm border-l-4 border-ink">
                {l.type} {l.startDay}{l.endDay !== l.startDay ? ` to ${l.endDay}` : ""} — <b className={l.status === "pending" ? "text-amber-700" : "text-ok"}>{l.status}</b>
              </p>
            ))}
          </section>
        )}
      </main>
    </>
  );
}
