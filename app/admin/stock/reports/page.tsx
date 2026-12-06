"use client";

import { useState } from "react";
import { btn, card, Err, money, OfficeShell, useOffice } from "@/components/stock/Office";

type R = {
  from: string; to: string; period: string;
  shrinkage: { rows: { locationName: string; period: string; counts: number; missingValue: number; netValue: number; missingQty: number }[]; top: { description: string; unit: string; missingQty: number; missingValue: number; vans: number }[]; unpriced: number };
  stockouts: { perVan: { locationName: string; trips: number; minutes: number }[]; topItems: { itemText: string; trips: number }[]; list: { id: string; at: string; itemText: string; jobNumber: string; kind: string; minutes: number | null; staffId: string; locationId: string | null }[] };
  staff: { id: string; name: string }[];
  locations: { id: string; name: string }[];
};

/** Shrinkage $ per van per week/month, top missing items, and stockout return trips (lost output). */
export default function ReportsPage() {
  const [period, setPeriod] = useState<"week" | "month">("month");
  const [from, setFrom] = useState("");
  const { data, error } = useOffice<R>("reports", `period=${period}${from ? `&from=${from}` : ""}`);
  const s = data?.shrinkage;
  const totalMissing = s?.rows.reduce((a, r) => a + r.missingValue, 0) || 0;
  const trips = data?.stockouts.perVan.reduce((a, r) => a + r.trips, 0) || 0;
  const mins = data?.stockouts.perVan.reduce((a, r) => a + r.minutes, 0) || 0;
  return (
    <OfficeShell title="Stock reports" wide>
      <Err msg={error} />
      <div className="flex flex-wrap gap-2 items-center mb-3">
        {(["week", "month"] as const).map((p) => <button key={p} className={`${btn} ${period === p ? "!bg-ink text-sun" : ""}`} onClick={() => setPeriod(p)}>Per {p}</button>)}
        <label className="text-sm">From <input type="date" value={from || data?.from || ""} onChange={(e) => setFrom(e.target.value)} className="border-2 border-ink p-1" /></label>
        <a className={btn} href={`/api/admin/stock/file?kind=shrinkage-csv&period=${period}${from ? `&from=${from}` : ""}`}>CSV</a>
      </div>
      <div className="grid grid-cols-3 gap-2 mb-4 text-center" data-testid="report-totals">
        <div className={card}><div className="text-2xl font-bold text-danger">{money(totalMissing)}</div><div className="text-xs">missing at counts</div></div>
        <div className={card}><div className="text-2xl font-bold">{trips}</div><div className="text-xs">stockout trips</div></div>
        <div className={card}><div className="text-2xl font-bold">{Math.round(mins / 6) / 10} h</div><div className="text-xs">output lost (logged)</div></div>
      </div>
      <h2 className="font-bold text-lg">Shrinkage per van</h2>
      <p className="text-xs text-muted">Missing = counted less than expected (last count + restocks − confirmed usage − adjustments), at last known ex-GST price.{s?.unpriced ? ` ${s.unpriced} missing line(s) have no price.` : ""}</p>
      <table className="w-full text-sm bg-white border-2 border-ink mt-1" data-testid="shrinkage-table">
        <thead className="bg-paper text-left"><tr><th className="p-1">Van</th><th className="p-1">{period === "week" ? "Week of" : "Month"}</th><th className="p-1 text-right">Counts</th><th className="p-1 text-right">Missing qty</th><th className="p-1 text-right">Missing $</th><th className="p-1 text-right">Net $</th></tr></thead>
        <tbody>
          {s?.rows.map((r) => <tr key={r.locationName + r.period} className="border-t border-ink/10"><td className="p-1">{r.locationName}</td><td className="p-1">{r.period}</td><td className="p-1 text-right">{r.counts}</td><td className="p-1 text-right">{r.missingQty}</td><td className="p-1 text-right font-bold text-danger">{money(r.missingValue)}</td><td className="p-1 text-right">{money(r.netValue)}</td></tr>)}
          {s && !s.rows.length && <tr><td className="p-2 text-muted" colSpan={6}>No counts in this period.</td></tr>}
        </tbody>
      </table>
      <h2 className="font-bold text-lg mt-5">Top missing items</h2>
      <table className="w-full text-sm bg-white border-2 border-ink mt-1" data-testid="top-missing">
        <tbody>
          {s?.top.map((t) => <tr key={t.description} className="border-t border-ink/10"><td className="p-1">{t.description}</td><td className="p-1 text-right">{t.missingQty} {t.unit}</td><td className="p-1 text-right">{t.vans} van(s)</td><td className="p-1 text-right font-bold">{money(t.missingValue)}</td></tr>)}
          {s && !s.top.length && <tr><td className="p-2 text-muted">Nothing missing.</td></tr>}
        </tbody>
      </table>
      <h2 className="font-bold text-lg mt-5">Stockouts: return trips per van</h2>
      <table className="w-full text-sm bg-white border-2 border-ink mt-1" data-testid="stockout-table">
        <tbody>
          {data?.stockouts.perVan.map((v) => <tr key={v.locationName} className="border-t border-ink/10"><td className="p-1">{v.locationName}</td><td className="p-1 text-right">{v.trips} trip(s)</td><td className="p-1 text-right">{v.minutes} min</td></tr>)}
          {data && !data.stockouts.perVan.length && <tr><td className="p-2 text-muted">No stockouts logged.</td></tr>}
        </tbody>
      </table>
      {data && data.stockouts.topItems.length > 0 && <p className="text-sm mt-2">Most often missing from vans: {data.stockouts.topItems.slice(0, 8).map((i) => `${i.itemText} (${i.trips})`).join(", ")}. Consider adding them to the van pars.</p>}
      <ul className="text-xs mt-2">
        {data?.stockouts.list.slice(0, 20).map((x) => <li key={x.id} className="border-t border-ink/10 py-0.5">{new Date(x.at).toLocaleString("en-AU", { timeZone: "Australia/Perth", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} · {data.locations.find((l) => l.id === x.locationId)?.name || "no van"} · {data.staff.find((s) => s.id === x.staffId)?.name || x.staffId} · {x.itemText} · job #{x.jobNumber || "?"} · {x.kind}{x.minutes ? ` · ${x.minutes} min` : ""}</li>)}
      </ul>
    </OfficeShell>
  );
}
