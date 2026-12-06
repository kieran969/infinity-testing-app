"use client";

import { useEffect, useState } from "react";
import { btn, btnSun, card, Err, office, OfficeShell, Ok, useOffice } from "@/components/stock/Office";
import type { JobKit, KitLine } from "@/config/stock/job-kits";

type Data = { kits: JobKit[]; settings: { daysAhead: number; useAi: boolean } };
const inp = "border border-ink p-1 w-full text-sm";

/** Office: the job kit per job type for "Heading to the wholesaler?", and how far ahead it looks. */
export default function JobKitsPage() {
  const { data, error, reload } = useOffice<Data>("job-kits");
  const [kits, setKits] = useState<JobKit[]>([]);
  const [set, setSet] = useState<Data["settings"] | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string>("");
  useEffect(() => {
    if (data) (setKits(data.kits), setSet(data.settings), setOpen((o) => o || data.kits[0]?.type || ""));
  }, [data]);
  const save = async (body: Record<string, unknown>, ok: string) => {
    const r = await office("job-kits", body);
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    setMsg(r.ok ? ok : "");
    if (r.ok) reload();
  };
  const upd = (i: number, k: Partial<JobKit>) => setKits(kits.map((x, j) => (j === i ? { ...x, ...k } : x)));
  const updLine = (i: number, li: number, l: Partial<KitLine>) => upd(i, { lines: kits[i].lines.map((x, j) => (j === li ? { ...x, ...l } : x)) });
  return (
    <OfficeShell title="Job kits (wholesaler list)" wide>
      <Err msg={error || err} />
      <Ok msg={msg} />
      {set && (
        <section className={`${card} mb-3 flex flex-wrap gap-4 items-center text-sm`} data-testid="wholesaler-settings">
          <label>Look ahead: today + <input type="number" min={0} max={10} className="w-14 border-2 border-ink p-1" value={set.daysAhead} onChange={(e) => setSet({ ...set, daysAhead: Number(e.target.value) })} data-testid="wh-days" /> working days</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={set.useAi} onChange={(e) => setSet({ ...set, useAi: e.target.checked })} /> AI reviews the job notes on top of the kit</label>
          <button className={btnSun} onClick={() => save({ settings: set }, "Saved.")}>Save</button>
        </section>
      )}
      <p className="text-sm mb-2">A job gets a kit when its description, job materials or attachment names match the kit's "recognise by" words. Gear is matched to the van list first, then the catalogue, by the search words. No prices are shown to techs or sent to the AI.</p>
      {kits.map((k, i) => (
        <section key={i} className={`${card} mb-3`} data-testid="kit">
          <button type="button" className="w-full text-left font-bold text-lg" onClick={() => setOpen(open === k.type ? "" : k.type)}>{open === k.type ? "▾" : "▸"} {k.label} <span className="text-xs text-muted">({k.lines.length} lines)</span></button>
          {open === k.type && (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-3 gap-2 text-sm">
                <label>Name<input className={inp} value={k.label} onChange={(e) => upd(i, { label: e.target.value })} /></label>
                <label>Type id<input className={inp} value={k.type} onChange={(e) => upd(i, { type: e.target.value })} /></label>
                <label>Recognise by (words, | between)<input className={inp} value={k.match} onChange={(e) => upd(i, { match: e.target.value })} /></label>
              </div>
              <table className="w-full text-xs">
                <thead><tr className="text-left"><th>Gear</th><th>Qty</th><th>Unit</th><th>Search words</th><th>Why</th><th>Check on site</th><th /></tr></thead>
                <tbody>
                  {k.lines.map((l, li) => (
                    <tr key={li} className="align-top">
                      <td><input className={inp} value={l.label} onChange={(e) => updLine(i, li, { label: e.target.value })} /></td>
                      <td className="w-14"><input className={inp} type="number" value={l.qty} onChange={(e) => updLine(i, li, { qty: Number(e.target.value) })} /></td>
                      <td className="w-16"><input className={inp} value={l.unit} onChange={(e) => updLine(i, li, { unit: e.target.value })} /></td>
                      <td><input className={inp} value={l.search} onChange={(e) => updLine(i, li, { search: e.target.value })} /></td>
                      <td><input className={inp} value={l.why} onChange={(e) => updLine(i, li, { why: e.target.value })} /></td>
                      <td><input className={inp} value={l.check || ""} onChange={(e) => updLine(i, li, { check: e.target.value })} /></td>
                      <td><button type="button" className="underline" onClick={() => upd(i, { lines: k.lines.filter((_, j) => j !== li) })}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex gap-2">
                <button type="button" className={btn} onClick={() => upd(i, { lines: [...k.lines, { key: `${k.type}-${Date.now().toString(36)}`, label: "", qty: 1, unit: "each", search: "", why: "" }] })}>+ Line</button>
                <button type="button" className={btn} onClick={() => setKits(kits.filter((_, j) => j !== i))}>Remove this job type</button>
              </div>
            </div>
          )}
        </section>
      ))}
      <div className="flex gap-2 flex-wrap">
        <button className={btn} onClick={() => { const t = `type_${kits.length + 1}`; setKits([...kits, { type: t, label: "New job type", match: "", lines: [] }]); setOpen(t); }}>+ Job type</button>
        <button className={btnSun} onClick={() => save({ kits }, "Job kits saved.")} data-testid="kits-save">Save job kits</button>
        <button className={btn} onClick={() => confirm("Go back to the suggested kits?") && save({ reset: true }, "Back to the suggested kits.")}>Reset to suggested</button>
      </div>
    </OfficeShell>
  );
}
