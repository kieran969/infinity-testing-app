"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api, postJson } from "@/lib/client/fetch";
import type { DayCell, WeekRow } from "@/lib/timesheets/calc";
import { addDays, perthDay, perthTime, weekStart } from "@/lib/timesheets/time";

type CC = { at: string; label: string; minutesOff: number; km: number | null; jobNumber?: string; mismatch: boolean; why: string } | null;
type Leave = { id: number; staffId: string; type: string; startDay: string; endDay: string; partDay: boolean; hours: number | null; note: string; status: string; hasCertificate: boolean; decidedBy: string | null; decisionNote: string | null; sm8Status: string | null; sm8Payload: string | null; createdAt: string };
type Audit = { id: number; at: string; actor: string; staffId: string; action: string; before: string | null; after: string | null; reason: string | null };
type Note = { at: string; staffId: string; kind: string; channel: string; result: string; title?: string };
type Data = {
  monday: string;
  sunday: string;
  rows: WeekRow[];
  crossCheck: Record<string, { in: CC; out: CC }>;
  crossCheckError: string;
  pending: Leave[];
  recentLeave: Leave[];
  audit: Audit[];
  notifications: Note[];
  staff: { id: string; name: string; role: string; timesheet: boolean; devices: number }[];
  flags: { leaveSm8Block: string; sms: { enabled: boolean; flag: string; missing: string[] }; push: string };
};
const LABEL: Record<string, string> = { sick: "Sick", annual: "Annual", personal: "Personal/Carer's", unpaid: "Unpaid" };
const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function Cross({ cc, late }: { cc: CC; late: boolean }) {
  if (!cc) return late ? <span className="block text-xs text-black/50">SM8: no clock/job record that day</span> : null;
  return (
    <span className={`block text-xs ${cc.mismatch ? "text-danger font-bold" : "text-black/60"}`} data-testid="sm8-cross">
      {cc.label}{cc.jobNumber ? ` #${cc.jobNumber}` : ""} {perthTime(cc.at)}
      {cc.km != null ? ` · ${cc.km} km` : ""}
      {cc.mismatch ? ` ⚠ ${cc.why}` : " ✓"}
    </span>
  );
}

export default function AdminPage() {
  const [week, setWeek] = useState(weekStart(perthDay()));
  const [tab, setTab] = useState<"week" | "leave" | "log">("week");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<{ row: WeekRow; cell: DayCell } | null>(null);
  const [open, setOpen] = useState<string>("");

  const load = useCallback(async () => {
    const r = await api<Data>(`/api/admin/timesheets?week=${week}`);
    if (r.ok) {
      setData(r.data);
      setError("");
    } else if (r.status === 403) setError("Office view needs an admin PIN.");
    else if (r.status !== 401) setError(r.data.error || "Could not load.");
  }, [week]);
  useEffect(() => {
    load();
  }, [load]);

  async function decide(l: Leave, decision: "approved" | "declined" | "cancelled") {
    let note = "";
    if (decision !== "approved") {
      note = prompt(decision === "declined" ? "Reason for declining (they will see this):" : "Reason for cancelling:") || "";
      if (!note.trim()) return;
    }
    const r = await postJson(`/api/admin/leave/${l.id}`, { decision, note });
    if (!r.ok) alert(r.data.error || "Could not save.");
    load();
  }

  const nameOf = (id: string) => data?.staff.find((s) => s.id === id)?.name || id;

  return (
    <>
      <Header title="OFFICE · TIMESHEETS" back="/time" />
      <main className="max-w-3xl mx-auto p-3 pb-28">
        <div className="grid grid-cols-3 gap-1">
          {(["week", "leave", "log"] as const).map((t) => (
            <button key={t} type="button" className={`tap font-bold border-2 border-ink ${tab === t ? "bg-ink text-white" : "bg-white"}`} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
              {t === "week" ? "Week" : t === "leave" ? `Leave${data?.pending.length ? ` (${data.pending.length})` : ""}` : "Log"}
            </button>
          ))}
        </div>
        {error && <p className="mt-3 border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {data && (
          <Link href="/admin/staff" className="mt-3 flex items-center justify-between bg-white border-2 border-ink p-3" data-testid="reminders-summary">
            <span>
              Reminders on: <b className={data.staff.filter((s) => s.timesheet && s.devices > 0).length < data.staff.filter((s) => s.timesheet).length ? "text-danger" : "text-ok"}>{data.staff.filter((s) => s.timesheet && s.devices > 0).length} of {data.staff.filter((s) => s.timesheet).length}</b>
            </span>
            <span className="font-bold underline">Staff & PINs ›</span>
          </Link>
        )}
        <Link href="/admin/warranty" className="mt-2 flex items-center justify-between bg-white border-2 border-ink p-3" data-testid="warranty-link">
          <span>Warranty claims</span>
          <span className="font-bold underline">Warranty ›</span>
        </Link>
        <Link href="/admin/stock" className="mt-2 flex items-center justify-between bg-white border-2 border-ink p-3" data-testid="stock-admin-link">
          <span>Van stock, orders, tools & van checks</span>
          <span className="font-bold underline">Stock ›</span>
        </Link>
        <Link href="/admin/tech" className="mt-2 flex items-center justify-between bg-white border-2 border-ink p-3" data-testid="tech-admin-link">
          <span>Tech tools (check in/out, photos, notes, materials, complete): switches, test jobs, sync log</span>
          <span className="font-bold underline">Tech tools ›</span>
        </Link>
        <Link href="/admin/site" className="mt-2 flex items-center justify-between bg-white border-2 border-ink p-3" data-testid="site-admin-link">
          <span>I'm stuck inbox, variation prices, ServiceM8 write-back, field settings</span>
          <span className="font-bold underline">Job site ›</span>
        </Link>

        {tab === "week" && (
          <>
            <div className="flex items-center justify-between mt-3">
              <button type="button" className="tap px-4 border-2 border-ink bg-white font-bold" onClick={() => setWeek(addDays(week, -7))}>‹</button>
              <p className="font-bold">Week {fmt(week)} – {fmt(addDays(week, 6))}</p>
              <button type="button" className="tap px-4 border-2 border-ink bg-white font-bold" onClick={() => setWeek(addDays(week, 7))}>›</button>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <a className="tap grid place-items-center bg-sun font-bold" href={`/api/admin/timesheets/weekly?week=${week}&format=pdf`} data-testid="export-pdf">Export PDF</a>
              <a className="tap grid place-items-center border-2 border-ink bg-white font-bold" href={`/api/admin/timesheets/weekly?week=${week}&format=csv`}>Export CSV</a>
            </div>
            {data?.crossCheckError && <p className="mt-2 text-xs text-black/60">{data.crossCheckError}</p>}
            {data?.rows.map((row) => (
              <section key={row.staffId} className="mt-3 bg-white border-2 border-ink" data-testid="week-row">
                <button type="button" className="w-full text-left p-3 flex justify-between items-start gap-2" onClick={() => setOpen(open === row.staffId ? "" : row.staffId)}>
                  <span>
                    <b>{row.name}</b>
                    {row.flagged > 0 && <span className="ml-2 text-xs font-bold text-danger">{row.flagged} flagged</span>}
                  </span>
                  <span className="text-right text-sm">
                    <b className="text-lg">{row.total.toFixed(2)} h</b>
                    <span className="block text-xs text-black/60">worked {row.worked.toFixed(2)}{row.leaveTotal ? ` · leave ${row.leaveTotal.toFixed(2)}` : ""}</span>
                  </span>
                </button>
                <div className="grid grid-cols-7 border-t border-black/10 text-center text-xs">
                  {row.days.map((c) => (
                    <div key={c.day} className={`py-2 border-r border-black/10 last:border-r-0 ${c.holiday ? "bg-sun/20" : ""} ${c.flags.length ? "bg-red-50" : ""}`}>
                      <div className="text-black/50">{c.dayName.slice(0, 2)}</div>
                      <div className="font-bold">{c.start ? c.hours.toFixed(1) : c.leave.length ? "" : "–"}</div>
                      {c.leave.map((l) => (
                        <div key={l.id} className={`font-bold ${l.status === "pending" ? "text-amber-700" : "text-blue-800"}`}>{l.label.slice(0, 4)}{l.hours ? ` ${l.hours}` : ""}</div>
                      ))}
                      {c.flags.length > 0 && <div className="text-danger font-bold">!</div>}
                    </div>
                  ))}
                </div>
                {open === row.staffId && (
                  <div className="border-t border-black/10 p-3 text-sm space-y-3" data-testid="row-detail">
                    {row.days.filter((c) => c.start || c.leave.length || c.holiday).map((c) => {
                      const cc = data.crossCheck[`${row.staffId}|${c.day}`];
                      return (
                        <div key={c.day} className="border-l-4 border-ink pl-2">
                          <div className="flex justify-between">
                            <b>{c.dayName} {fmt(c.day)}{c.holiday ? ` · ${c.holiday}` : ""}</b>
                            <button type="button" className="underline font-bold" onClick={() => setEdit({ row, cell: c })} data-testid="edit-day">Edit</button>
                          </div>
                          {c.start && (
                            <>
                              <p>
                                In <b>{c.start}</b>{c.startMap && <> · <a className="underline" href={c.startMap} target="_blank" rel="noreferrer">map{c.startAcc != null ? ` ±${c.startAcc}m` : ""}</a></>}
                                {c.flags.includes("late in") && <span className="text-danger font-bold"> · entered late</span>}
                              </p>
                              <Cross cc={cc?.in || null} late={c.flags.includes("late in")} />
                              <p>
                                Out <b>{c.end || "…"}</b>{c.endMap && <> · <a className="underline" href={c.endMap} target="_blank" rel="noreferrer">map{c.endAcc != null ? ` ±${c.endAcc}m` : ""}</a></>}
                                {c.flags.includes("late out") && <span className="text-danger font-bold"> · entered late</span>}
                              </p>
                              {c.end && <Cross cc={cc?.out || null} late={c.flags.includes("late out")} />}
                              <p>Break {c.breakMin} min · <b>{c.hours.toFixed(2)} h</b></p>
                            </>
                          )}
                          {c.leave.map((l) => <p key={l.id} className="text-blue-800 font-bold">{l.label} leave {l.hours} h ({l.status})</p>)}
                          {c.flags.length > 0 && <p className="text-danger text-xs font-bold">{c.flags.join(" · ")}</p>}
                          {c.note && <p className="text-black/60 text-xs">{c.note}</p>}
                        </div>
                      );
                    })}
                    <button type="button" className="underline font-bold" onClick={() => setEdit({ row, cell: row.days[0] })}>Add or fix a day…</button>
                  </div>
                )}
              </section>
            ))}
            <p className="mt-3 text-xs text-black/60">Tap a person for times, GPS map links, the ServiceM8 cross-check (clock on/off and job check-ins; ServiceM8 keeps no GPS history in its API) and edits. Red = flagged. PH = public holiday.</p>
          </>
        )}

        {tab === "leave" && (
          <>
            <h2 className="font-bold text-lg mt-4">Waiting for a decision</h2>
            {data?.pending.length === 0 && <p className="text-sm text-black/60">Nothing to approve.</p>}
            {data?.pending.map((l) => (
              <LeaveCard key={l.id} l={l} name={nameOf(l.staffId)}>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <button type="button" className="tap bg-ok text-white font-bold" onClick={() => decide(l, "approved")} data-testid="approve">Approve</button>
                  <button type="button" className="tap bg-danger text-white font-bold" onClick={() => decide(l, "declined")} data-testid="decline">Decline</button>
                </div>
              </LeaveCard>
            ))}
            <h2 className="font-bold text-lg mt-6">Recent</h2>
            {data?.recentLeave.filter((l) => l.status !== "pending").map((l) => (
              <LeaveCard key={l.id} l={l} name={nameOf(l.staffId)}>
                {l.status === "approved" && <button type="button" className="mt-2 underline font-bold" onClick={() => decide(l, "cancelled")}>Cancel this leave</button>}
              </LeaveCard>
            ))}
            <p className="mt-4 text-xs text-black/60">ServiceM8 blocking: <b>{data?.flags.leaveSm8Block}</b>. Each card shows exactly what would be written.</p>
          </>
        )}

        {tab === "log" && (
          <>
            <h2 className="font-bold text-lg mt-4">Status</h2>
            <p className="text-sm">Push: <b>{data?.flags.push}</b> · SMS fallback: <b>{data?.flags.sms.enabled ? "on" : `off${data?.flags.sms.missing.length ? ` (needs ${data.flags.sms.missing.join(", ")})` : ""}`}</b> · ServiceM8 leave block: <b>{data?.flags.leaveSm8Block}</b></p>
            <div className="mt-2 text-sm">
              {data?.staff.filter((s) => s.timesheet).map((s) => <p key={s.id}>{s.name}: {s.devices ? `${s.devices} phone(s) with notifications` : <span className="text-danger font-bold">no notifications yet</span>}</p>)}
            </div>
            <ReminderTools />
            <h2 className="font-bold text-lg mt-6">Edits (audit trail)</h2>
            {data?.audit.length === 0 && <p className="text-sm text-black/60">No edits this week.</p>}
            {data?.audit.map((a) => (
              <div key={a.id} className="bg-white p-2 mt-2 text-xs border-l-4 border-ink">
                <b>{perthDay(a.at)} {perthTime(a.at)}</b> {a.actor} · {nameOf(a.staffId)} · {a.action}
                <p>Reason: {a.reason}</p>
                <p className="text-black/60 break-all">Before {a.before || "-"} → after {a.after || "-"}</p>
              </div>
            ))}
            <h2 className="font-bold text-lg mt-6">Notifications sent</h2>
            {data?.notifications.map((n, i) => (
              <p key={i} className="text-xs mt-1">{perthDay(n.at)} {perthTime(n.at)} · {nameOf(n.staffId)} · {n.kind} · {n.channel}: {n.result}</p>
            ))}
          </>
        )}
        <p className="mt-8 text-center"><Link className="underline" href="/jobs">Jobs & forms</Link></p>
      </main>
      {edit && data && <EditDialog row={edit.row} cell={edit.cell} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function LeaveCard({ l, name, children }: { l: Leave; name: string; children?: React.ReactNode }) {
  const [show, setShow] = useState(false);
  let writes: { method: string; path: string; body: unknown }[] = [];
  try {
    const saved = l.sm8Payload ? JSON.parse(l.sm8Payload) : null;
    writes = Array.isArray(saved) ? saved : saved?.writes || [];
  } catch {
    writes = [];
  }
  return (
    <div className="bg-white border-2 border-ink p-3 mt-2 text-sm" data-testid="leave-card">
      <div className="flex justify-between gap-2">
        <b>{name}</b>
        <b className={l.status === "approved" ? "text-ok" : l.status === "pending" ? "text-amber-700" : "text-danger"}>{l.status}</b>
      </div>
      <p><b>{LABEL[l.type] || l.type}</b> · {l.startDay}{l.endDay !== l.startDay ? ` to ${l.endDay}` : ""}{l.partDay ? ` · ${l.hours} h` : ""}</p>
      {l.note && <p className="text-black/70">“{l.note}”</p>}
      {l.hasCertificate && <a className="underline font-bold" href={`/api/admin/leave/${l.id}/certificate`} target="_blank" rel="noreferrer">View certificate</a>}
      {l.decidedBy && <p className="text-xs text-black/60">By {l.decidedBy}{l.decisionNote ? ` – ${l.decisionNote}` : ""}</p>}
      {l.sm8Status && (
        <p className="text-xs mt-1">
          ServiceM8: {l.sm8Status}{" "}
          {writes.length > 0 && <button type="button" className="underline" onClick={() => setShow(!show)}>{show ? "hide" : "show"} what it writes</button>}
        </p>
      )}
      {l.sm8Status && /fail/.test(l.sm8Status) && (
        <button type="button" className="mt-1 underline font-bold text-danger" onClick={async () => { const r = await postJson(`/api/admin/leave/${l.id}`, { decision: "resync" }); alert(r.ok ? `ServiceM8: ${(r.data as { leave?: { sm8Status?: string } }).leave?.sm8Status}` : r.data.error || "Failed"); location.reload(); }}>
          Retry ServiceM8
        </button>
      )}
      {show && <pre className="text-[10px] bg-black/5 p-2 mt-1 overflow-x-auto">{JSON.stringify(writes, null, 1)}</pre>}
      {children}
    </div>
  );
}

function ReminderTools() {
  const [out, setOut] = useState("");
  async function run(kind: "in" | "out", dryRun: boolean) {
    if (!dryRun && !confirm(`Send the ${kind === "in" ? "check-in" : "check-out"} reminder now to everyone who hasn't?`)) return;
    const r = await postJson("/api/admin/reminders", { kind, dryRun });
    const d = r.data as { sent?: { staffId: string }[]; skipped?: string; wouldSend?: string[] };
    setOut(r.ok ? (d.skipped ? `Skipped: ${d.skipped}` : `${dryRun ? "Would remind" : "Reminded"}: ${(d.wouldSend || d.sent?.map((s) => s.staffId) || []).join(", ") || "nobody"}`) : r.data.error || "Failed");
  }
  return (
    <div className="mt-3">
      <p className="font-bold text-sm">Reminders (auto 7:00 and 18:00 Mon–Fri)</p>
      <div className="grid grid-cols-2 gap-2 mt-1">
        <button type="button" className="tap border-2 border-ink bg-white font-bold text-sm" onClick={() => run("in", true)}>Who'd get 7am?</button>
        <button type="button" className="tap border-2 border-ink bg-white font-bold text-sm" onClick={() => run("out", true)}>Who'd get 6pm?</button>
        <button type="button" className="tap bg-ink text-white font-bold text-sm" onClick={() => run("in", false)} data-testid="send-in-reminder">Send check-in reminder</button>
        <button type="button" className="tap bg-ink text-white font-bold text-sm" onClick={() => run("out", false)}>Send check-out reminder</button>
      </div>
      {out && <p className="text-xs mt-2" data-testid="reminder-out">{out}</p>}
    </div>
  );
}

function EditDialog({ row, cell, onClose, onSaved }: { row: WeekRow; cell: DayCell; onClose: () => void; onSaved: () => void }) {
  const [day, setDay] = useState(cell.day);
  const c = row.days.find((d) => d.day === day) || cell;
  const [start, setStart] = useState(cell.start);
  const [end, setEnd] = useState(cell.end);
  const [brk, setBrk] = useState(String(cell.breakMin || 0));
  const [note, setNote] = useState(cell.note || "");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setStart(c.start);
    setEnd(c.end);
    setBrk(String(c.breakMin || 0));
    setNote(c.note || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);
  async function save() {
    const errs: Record<string, string> = {};
    if (!reason.trim()) errs.reason = "Say why you're changing it (kept in the audit trail).";
    if (start && end && end <= start) errs.end = "Finish must be after the start.";
    if (end && !start) errs.start = "Enter a start time.";
    if (!/^\d+$/.test(brk || "0")) errs.breakMinutes = "Whole minutes.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const r = await postJson("/api/admin/timesheets/entry", { staffId: row.staffId, day, start, end, breakMinutes: Number(brk || 0), note, reason });
    setBusy(false);
    if (!r.ok) return setErrors(r.data.issues || { reason: r.data.error || "Could not save." });
    onSaved();
  }
  const box = (k: string) => `mt-1 w-full text-lg border-2 px-2 py-2 ${errors[k] ? "border-danger bg-red-50" : "border-ink bg-white"}`;
  const err = (k: string) => errors[k] && <span className="block text-danger font-bold text-xs mt-1" role="alert">{errors[k]}</span>;
  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-end sm:place-items-center" data-testid="edit-dialog">
      <div className="bg-[#f5f3ed] w-full max-w-md p-4 safe-bottom">
        <p className="font-bold text-lg">Edit {row.name}</p>
        <label className="block mt-2 font-bold text-sm">Day
          <select className={box("day")} value={day} onChange={(e) => setDay(e.target.value)}>
            {row.days.map((d) => <option key={d.day} value={d.day}>{d.dayName} {fmt(d.day)}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-3 gap-2 mt-2">
          <label className="block font-bold text-sm">Start<input type="time" className={box("start")} value={start} onChange={(e) => setStart(e.target.value)} />{err("start")}</label>
          <label className="block font-bold text-sm">Finish<input type="time" className={box("end")} value={end} onChange={(e) => setEnd(e.target.value)} />{err("end")}</label>
          <label className="block font-bold text-sm">Break min<input inputMode="numeric" className={box("breakMinutes")} value={brk} onChange={(e) => setBrk(e.target.value.replace(/[^0-9]/g, ""))} />{err("breakMinutes")}</label>
        </div>
        <label className="block mt-2 font-bold text-sm">Note<input className={box("note")} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <label className="block mt-2 font-bold text-sm">Reason for the change <span className="text-danger">*</span><input className={box("reason")} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="edit-reason" />{err("reason")}</label>
        <p className="text-xs text-black/60 mt-1">Clear both times to remove the day. Every change is kept with your name and reason.</p>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <button type="button" className="tap border-2 border-ink bg-white font-bold" onClick={onClose}>Cancel</button>
          <button type="button" disabled={busy} className="tap bg-ink text-white font-bold" onClick={save} data-testid="edit-save">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
