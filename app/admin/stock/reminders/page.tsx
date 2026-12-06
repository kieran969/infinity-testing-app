"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { btn, btnSun, card, Err, office, OfficeShell, Ok, useOffice } from "@/components/stock/Office";

type Settings = { enabled: boolean; intervalHours: number; startHour: number; endHour: number; days: number[]; skipHolidays: boolean; notifyDriver: boolean; office: string[] | null; orderPauseDays: number };
type Rem = { id: string; description: string; locationName: string; locationKind: string; kind: "out" | "low"; status: string; driverName: string; createdByName: string; createdAt: string; pausedUntil: string | null; orderPo: string | null; resolvedByName: string; resolvedAt: string | null };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = Array.from({ length: 12 }, (_, i) => i + 7);
const hr = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Perth", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "");

/** Office: restock reminder settings (repeat, hours, who's told) and every open reminder. */
export default function RestockRemindersOffice() {
  const cfg = useOffice<{ settings: Settings; office: { id: string; name: string }[] }>("restock-settings");
  const list = useOffice<{ reminders: Rem[]; closed: Rem[] }>("reminders");
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (cfg.data) setS(cfg.data.settings);
  }, [cfg.data]);
  const save = async () => {
    const r = await office("restock-settings", { settings: s });
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    setMsg(r.ok ? "Saved. The next hourly check uses these settings." : "");
  };
  const resolve = async (id: string, action: "restocked" | "cancel") => {
    const r = await fetch("/api/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "resolve-reminder", id, action }) });
    setMsg(r.ok ? (action === "cancel" ? "Cancelled for everyone." : "Marked restocked for everyone.") : "Could not update.");
    list.reload();
  };
  const allOffice = s?.office == null;
  return (
    <OfficeShell title="Restock reminders">
      <Err msg={cfg.error || list.error || err} />
      <Ok msg={msg} />
      {s && cfg.data && (
        <section className={`${card} space-y-3 mb-4`} data-testid="restock-settings">
          <label className="flex items-center gap-2 font-bold"><input type="checkbox" className="w-5 h-5" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} data-testid="rs-enabled" /> Repeat push notifications until restocked</label>
          <div className="flex flex-wrap gap-3 text-sm items-center">
            <label>Every <select className="border-2 border-ink p-1 bg-white" value={s.intervalHours} onChange={(e) => setS({ ...s, intervalHours: Number(e.target.value) })} data-testid="rs-interval">{[1, 2, 3, 4].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""}</option>)}</select></label>
            <label>from <select className="border-2 border-ink p-1 bg-white" value={s.startHour} onChange={(e) => setS({ ...s, startHour: Number(e.target.value) })} data-testid="rs-start">{HOURS.map((h) => <option key={h} value={h}>{hr(h)}</option>)}</select></label>
            <label>to <select className="border-2 border-ink p-1 bg-white" value={s.endHour} onChange={(e) => setS({ ...s, endHour: Number(e.target.value) })} data-testid="rs-end">{HOURS.map((h) => <option key={h} value={h}>{hr(h)}</option>)}</select></label>
            <span className="text-muted">Perth time</span>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            {DAYS.map((d, i) => (
              <label key={d} className={`border-2 border-ink px-2 py-1 font-bold ${s.days.includes(i) ? "bg-ink text-sun" : "bg-white"}`}>
                <input type="checkbox" className="sr-only" checked={s.days.includes(i)} onChange={(e) => setS({ ...s, days: e.target.checked ? [...s.days, i] : s.days.filter((x) => x !== i) })} />{d}
              </label>
            ))}
            <label className="flex items-center gap-1"><input type="checkbox" checked={s.skipHolidays} onChange={(e) => setS({ ...s, skipHolidays: e.target.checked })} /> skip WA public holidays</label>
          </div>
          <div className="text-sm space-y-1">
            <p className="font-bold">Who gets the push</p>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.notifyDriver} onChange={(e) => setS({ ...s, notifyDriver: e.target.checked })} data-testid="rs-driver" /> The van's assigned driver (from Vehicles & drivers), for their own van</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={allOffice} onChange={(e) => setS({ ...s, office: e.target.checked ? null : [] })} data-testid="rs-all-office" /> Every office user (all vans and the workshop)</label>
            {!allOffice && (
              <div className="pl-6 grid grid-cols-2 gap-1">
                {cfg.data.office.map((o) => (
                  <label key={o.id} className="flex items-center gap-2"><input type="checkbox" checked={s.office!.includes(o.id)} onChange={(e) => setS({ ...s, office: e.target.checked ? [...s.office!, o.id] : s.office!.filter((x) => x !== o.id) })} /> {o.name}</label>
                ))}
              </div>
            )}
            <p className="text-xs text-muted">Workshop reminders go to the office only. Several open items for one person come as one notification.</p>
          </div>
          <label className="text-sm block">"Ordered" pauses a reminder for <input type="number" min={1} max={30} className="w-14 border-2 border-ink p-1" value={s.orderPauseDays} onChange={(e) => setS({ ...s, orderPauseDays: Number(e.target.value) })} /> days by default (the person can pick a date).</label>
          <div className="flex gap-2 flex-wrap">
            <button className={btnSun} onClick={save} data-testid="rs-save">Save settings</button>
            <button className={btn} onClick={async () => { const r = await fetch("/api/admin/stock?op=restock-preview").then((x) => x.json()); setPreview(r.skipped ? `Right now: ${r.skipped}.` : r.pushes.length ? `Right now this would notify: ${r.pushes.map((p: { name: string; items: number }) => `${p.name} (${p.items})`).join(", ")}.` : "Nobody is due a reminder right now."); }} data-testid="rs-preview">Who would be reminded now?</button>
          </div>
          {preview && <p className="text-sm" data-testid="rs-preview-text">{preview}</p>}
          <p className="text-[11px] text-muted">The server checks every hour from 7 am to 6 pm Perth on weekdays. iPhones only get pushes when the app is on the Home Screen (iOS 16.4+) and notifications are allowed.</p>
        </section>
      )}
      <h2 className="font-bold text-lg">Open ({list.data?.reminders.length ?? "…"})</h2>
      <ul className="space-y-2 mt-1" data-testid="office-reminders">
        {list.data?.reminders.map((r) => (
          <li key={r.id} className={`${card} text-sm flex justify-between gap-2`}>
            <span>
              <b>{r.description}</b> · {r.locationKind === "workshop" ? "🏭" : "🚐"} {r.locationName}{r.driverName ? ` (${r.driverName})` : ""}
              <span className="block text-xs text-muted">{r.kind === "out" ? "Ran out" : "Low"} · {r.createdByName || "auto"} {when(r.createdAt)}{r.status === "ordered" ? ` · ordered${r.orderPo ? ` ${r.orderPo}` : ""}, paused until ${r.pausedUntil}` : ""}</span>
            </span>
            <span className="flex gap-1 shrink-0 h-fit">
              <button className={btnSun} onClick={() => resolve(r.id, "restocked")}>Restocked</button>
              <button className={btn} onClick={() => resolve(r.id, "cancel")}>Cancel</button>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm mt-3"><Link className="underline font-bold" href="/admin/stock">Restock list & supplier orders →</Link> open reminders are tagged 🔔 there and can be added to the next order.</p>
    </OfficeShell>
  );
}
