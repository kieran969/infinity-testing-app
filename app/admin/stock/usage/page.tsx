"use client";

import { useState } from "react";
import { btn, btnSun, card, CatalogueSearch, Err, office, OfficeShell, Ok, useOffice, type Loc } from "@/components/stock/Office";

type P = { id: string; jobNumber: string; staffId: string | null; locationId: string | null; itemId: string | null; name: string; description: string; qty: number; at: string; status: string };
type U = { key: string; name: string; code: string; lines: number; qty: number };

/** ServiceM8 job materials (read-only pull) → suggested van deductions; map unmatched material names to catalogue items. */
export default function UsagePage() {
  const { data, error, reload } = useOffice<{ pending: P[]; unmatched: U[]; locations: Loc[] }>("usage");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [mapping, setMapping] = useState("");
  const [loc, setLoc] = useState<Record<string, string>>({});
  const vans = data?.locations.filter((l) => l.kind === "van") || [];
  const name = (id: string | null) => data?.locations.find((l) => l.id === id)?.name || "no van";
  const sync = async () => {
    setMsg("Reading ServiceM8…");
    const r = await office("sync-usage");
    const d = r.data as { added: number; matched: number; unmatched: number; noVan: number; jobs: number; skipped: string };
    setMsg(r.ok ? `Read ${d.jobs} job(s): ${d.added} new lines (${d.matched} matched to a van, ${d.unmatched} unmatched, ${d.noVan} with no assigned van).${d.skipped ? " " + d.skipped : ""}` : "");
    setErr(r.ok ? "" : r.data.error || "Sync failed.");
    reload();
  };
  const decide = async (p: P, action: "confirm" | "dismiss") => {
    const r = await office("pending", { id: p.id, action, locationId: loc[p.id] || p.locationId });
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    reload();
  };
  const map = async (key: string, itemId: string) => {
    const r = await office("map", { key, itemId });
    setErr(r.ok ? "" : r.data.error || "Could not map.");
    setMapping("");
    reload();
  };
  return (
    <OfficeShell title="ServiceM8 usage" wide>
      <Err msg={error || err} />
      <Ok msg={msg} />
      <div className={`${card} text-sm mb-3`}>
        <p>Reads job materials from ServiceM8 (never writes), finds the tech scheduled on each job, and suggests taking those items off that tech's van. Runs every weekday at 2 pm; techs can confirm on their phone too.</p>
        <button className={`${btnSun} mt-2`} onClick={sync} data-testid="usage-sync">Sync now</button>
      </div>
      <h2 className="font-bold text-lg">Suggested deductions ({data?.pending.length ?? 0})</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white border-2 border-ink" data-testid="usage-pending">
          <thead className="bg-paper text-left"><tr><th className="p-1">Job</th><th className="p-1">Material → item</th><th className="p-1 text-right">Qty</th><th className="p-1">Van</th><th></th></tr></thead>
          <tbody>
            {data?.pending.map((p) => (
              <tr key={p.id} className="border-t border-ink/10">
                <td className="p-1">#{p.jobNumber || "?"}</td>
                <td className="p-1">{p.name}<span className="block text-xs text-muted">→ {p.description || "?"}</span></td>
                <td className="p-1 text-right">{p.qty}</td>
                <td className="p-1">
                  {p.status === "nolocation" ? (
                    <select value={loc[p.id] || ""} onChange={(e) => setLoc({ ...loc, [p.id]: e.target.value })} className="border border-ink p-0.5 bg-white"><option value="">pick van…</option>{vans.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
                  ) : name(p.locationId)}
                </td>
                <td className="p-1 whitespace-nowrap"><button className={btn} onClick={() => decide(p, "confirm")}>Deduct</button> <button className="underline text-xs" onClick={() => decide(p, "dismiss")}>dismiss</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="font-bold text-lg mt-6">Unmatched material names ({data?.unmatched.length ?? 0})</h2>
      <p className="text-xs text-muted">Map a ServiceM8 material to a catalogue item once; future jobs match automatically. Labour/package lines (e.g. "Installation of a 6.6kW system") aren't van stock: mark them "Not stock".</p>
      {data && data.unmatched.length > 0 && <button className={`${btn} my-2`} onClick={async () => { await office("ignore-unmatched"); reload(); }} data-testid="usage-ignore-all">Mark all unmatched as not stock</button>}
      <ul className="space-y-2" data-testid="usage-unmatched">
        {data?.unmatched.map((u) => (
          <li key={u.key} className={`${card} text-sm`}>
            <div className="flex flex-wrap gap-2 items-center">
              <span className="flex-1"><b>{u.name || "(no name)"}</b>{u.code ? ` · ${u.code}` : ""} <span className="text-muted">{u.lines} line(s), qty {u.qty}</span></span>
              <button className={btn} onClick={() => setMapping(mapping === u.key ? "" : u.key)}>Map to item</button>
              <button className={btn} onClick={() => map(u.key, "ignore")}>Not stock</button>
            </div>
            {mapping === u.key && <div className="mt-2"><CatalogueSearch onPick={(i) => map(u.key, i.id)} /></div>}
          </li>
        ))}
      </ul>
    </OfficeShell>
  );
}
