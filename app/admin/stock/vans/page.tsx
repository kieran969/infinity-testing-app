"use client";

import { useEffect, useState } from "react";
import { btn, btnSun, card, Err, money, office, OfficeShell, Ok, useOffice, type Loc } from "@/components/stock/Office";

type Overview = { locations: Loc[]; staff: { id: string; name: string }[]; settings: { reminder: { enabled: boolean; weekday: number; hour: number }; morningPickList: { enabled: boolean }; workshopAddress: string; poPrefix: string } };
type CountRec = { id: string; at: string; signedName: string; varianceQty: number; missingValue: number; netValue: number; baseline: boolean; lines: { itemId: string; description: string; unit: string; expected: number | null; counted: number; variance: number; value: number | null }[] };
type Detail = { location: Loc; counts: CountRec[]; moves: { at: string; description: string; delta: number; kind: string; ref: string; actor: string }[]; transfers: { id: string; status: string; createdAt: string; lines: { description: string; qty: number; receivedQty: number | null }[] }[] };
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const when = (iso: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Perth", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/** Vans + Workshop: add, rename, archive, assign a driver from the roster; counts with variance; stock settings. */
export default function VansPage() {
  const { data, error, reload } = useOffice<Overview>("overview");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [newName, setNewName] = useState("");
  const [open, setOpen] = useState("");
  const [rem, setRem] = useState<Overview["settings"] | null>(null);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (data) setRem(data.settings);
  }, [data]);
  const save = async (l: Partial<Loc> & { name: string }, ok: string) => {
    const r = await office("location", l);
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    setMsg(r.ok ? ok : "");
    reload();
  };
  return (
    <OfficeShell title="Vans & Workshop">
      <Err msg={error || err} />
      <Ok msg={msg} />
      <ul className="space-y-2" data-testid="vans-list">
        {data?.locations.map((l) => (
          <li key={l.id} className={`${card} ${l.archived ? "opacity-50" : ""}`}>
            <div className="flex flex-wrap gap-2 items-center">
              <input defaultValue={l.name} onBlur={(e) => e.target.value.trim() && e.target.value !== l.name && save({ ...l, name: e.target.value }, "Renamed.")} className="font-bold border-2 border-ink p-1 w-40" aria-label="Name" />
              {l.kind === "van" ? (
                <select value={l.staffId || ""} onChange={(e) => save({ ...l, staffId: e.target.value || null }, "Driver saved.")} className="border-2 border-ink p-1 bg-white" data-testid="van-driver">
                  <option value="">No driver assigned</option>
                  {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              ) : (
                <span className="text-xs bg-ink text-sun px-1">WORKSHOP · default delivery</span>
              )}
              <span className="flex-1" />
              <button className={btn} onClick={() => setOpen(open === l.id ? "" : l.id)}>{open === l.id ? "Hide" : "Counts & moves"}</button>
              {l.kind === "van" && <button className={btn} onClick={() => save({ ...l, archived: !l.archived }, l.archived ? "Restored." : "Archived.")}>{l.archived ? "Restore" : "Archive"}</button>}
            </div>
            {open === l.id && <LocationDetail id={l.id} />}
          </li>
        ))}
      </ul>
      <div className="flex gap-2 mt-3">
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New van name, e.g. Ranger" className="flex-1 border-2 border-ink p-2" data-testid="van-new-name" />
        <button className={btnSun} disabled={!newName.trim()} onClick={() => save({ name: newName.trim() }, "Van added with the suggested kit.").then(() => setNewName(""))} data-testid="van-add">Add van</button>
      </div>
      {rem && (
        <section className={`${card} mt-6 space-y-2 text-sm`} data-testid="stock-settings">
          <h2 className="font-bold text-lg">Settings</h2>
          <label className="flex items-center gap-2 font-bold">
            <input type="checkbox" className="w-5 h-5" checked={rem.reminder.enabled} onChange={(e) => setRem({ ...rem, reminder: { ...rem.reminder, enabled: e.target.checked } })} data-testid="reminder-enabled" />
            Weekly "count your van" push reminder (off until you turn it on)
          </label>
          <div className="flex gap-2 items-center">
            <select value={rem.reminder.weekday} onChange={(e) => setRem({ ...rem, reminder: { ...rem.reminder, weekday: Number(e.target.value) } })} className="border-2 border-ink p-1 bg-white">
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
            <select value={rem.reminder.hour} onChange={(e) => setRem({ ...rem, reminder: { ...rem.reminder, hour: Number(e.target.value) } })} className="border-2 border-ink p-1 bg-white">
              <option value={7}>7:00 am</option><option value={14}>2:00 pm</option><option value={18}>6:00 pm</option>
            </select>
            <span className="text-xs text-muted">Perth time. Skips public holidays and anyone on leave; only drivers with a van.</span>
          </div>
          <label className="flex items-center gap-2 font-bold">
            <input type="checkbox" className="w-5 h-5" checked={rem.morningPickList.enabled} onChange={(e) => setRem({ ...rem, morningPickList: { enabled: e.target.checked } })} data-testid="pick-enabled" />
            7 am push to the office with tomorrow's restock pick list (off until you turn it on; workdays only, only when there's something to pick)
          </label>
          <label className="block">Workshop delivery address (on POs)<input value={rem.workshopAddress} onChange={(e) => setRem({ ...rem, workshopAddress: e.target.value })} className="w-full border-2 border-ink p-1" /></label>
          <label className="block">PO number prefix<input value={rem.poPrefix} onChange={(e) => setRem({ ...rem, poPrefix: e.target.value.toUpperCase() })} className="w-40 border-2 border-ink p-1" /></label>
          <div className="flex gap-2">
            <button className={btnSun} onClick={async () => { const r = await office("settings", rem); setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || "Could not save."); setMsg(r.ok ? "Settings saved." : ""); reload(); }} data-testid="settings-save">Save settings</button>
            <button className={btn} onClick={async () => { const r = await fetch("/api/admin/stock?op=reminder-preview").then((x) => x.json()); setPreview(`Would notify ${r.sent?.length || 0} driver(s)${r.skippedStaff?.length ? `; skipped: ${r.skippedStaff.map((s: { name: string; why: string }) => `${s.name} (${s.why})`).join(", ")}` : ""}.`); }}>Who would get it today?</button>
          </div>
          {preview && <p className="text-xs">{preview}</p>}
        </section>
      )}
    </OfficeShell>
  );
}

function LocationDetail({ id }: { id: string }) {
  const { data } = useOffice<Detail>("location", `id=${id}`);
  const [open, setOpen] = useState("");
  if (!data) return <p className="text-sm mt-2">Loading…</p>;
  return (
    <div className="mt-3 text-sm space-y-3" data-testid="location-detail">
      <div>
        <h3 className="font-bold">Counts (signed off)</h3>
        {!data.counts.length && <p className="text-muted">No counts yet.</p>}
        <ul className="divide-y divide-ink/10">
          {data.counts.map((c) => (
            <li key={c.id} className="py-1">
              <button className="w-full text-left flex justify-between" onClick={() => setOpen(open === c.id ? "" : c.id)}>
                <span>{when(c.at)} · {c.signedName} · {c.lines.length} items{c.baseline ? " · first count" : ""}</span>
                <span className={c.missingValue > 0 ? "text-danger font-bold" : ""}>{c.missingValue > 0 ? `−${money(c.missingValue)} missing` : "no loss"}</span>
              </button>
              {open === c.id && (
                <table className="w-full text-xs mt-1">
                  <thead><tr className="text-left text-muted"><th>Item</th><th className="text-right">Expected</th><th className="text-right">Counted</th><th className="text-right">Var</th><th className="text-right">$</th></tr></thead>
                  <tbody>
                    {c.lines.map((l) => (
                      <tr key={l.itemId} className={l.variance < 0 ? "text-danger" : ""}><td>{l.description}</td><td className="text-right">{l.expected ?? "–"}</td><td className="text-right">{l.counted}</td><td className="text-right">{l.variance}</td><td className="text-right">{money(l.value)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="font-bold">Recent stock moves</h3>
        <ul className="text-xs max-h-60 overflow-auto">
          {data.moves.map((m, i) => (
            <li key={i} className="flex gap-2 border-t border-ink/10 py-0.5"><span className="w-24 shrink-0">{when(m.at)}</span><span className="w-20 shrink-0 font-bold">{m.kind}</span><span className="flex-1">{m.description}</span><span className={m.delta < 0 ? "text-danger" : "text-ok"}>{m.delta > 0 ? "+" : ""}{m.delta}</span><span className="w-20 text-muted truncate">{m.ref}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}
