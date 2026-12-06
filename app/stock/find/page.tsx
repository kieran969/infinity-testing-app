"use client";

import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { RemindButtons } from "@/components/stock/Remind";

type Place = { locationId: string; name: string; kind: string; driver: string; qty: number; countedAt: string | null };
type Row = { itemId: string; sku: string; description: string; unit: string; places: Place[] };

/** Find a part: which van or the workshop has it, by current count, with the van's driver. */
export default function FindPartPage() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [me, setMe] = useState<{ admin: boolean; vanId: string | null; vanName: string } | null>(null);
  const [remind, setRemind] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/me").then((r) => (r.ok ? r.json() : null)).then((m) => m && setMe({ admin: m.role === "admin", vanId: m.vehicle?.id || null, vanName: m.vehicle?.name || "" })).catch(() => undefined);
  }, []);
  // Who can raise where: anyone for the workshop, the driver for their own van, the office for any van.
  const placesFor = (r: Row): { id: string; name: string }[] => {
    const out = [{ id: "workshop", name: "Workshop" }];
    if (me?.vanId) out.push({ id: me.vanId, name: me.vanName });
    if (me?.admin) for (const p of r.places) if (p.kind === "van" && !out.some((o) => o.id === p.locationId)) out.push({ id: p.locationId, name: p.name });
    return out;
  };
  useEffect(() => {
    if (q.trim().length < 2) return setRows(null);
    const t = setTimeout(() => {
      fetch(`/api/site?op=find&q=${encodeURIComponent(q.trim())}`)
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) return setError(d.error || "Search needs signal.");
          setError("");
          setRows(d.items);
        })
        .catch(() => setError("Find a part needs signal (it checks every van's current count)."));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <>
      <Header back="/home" title="FIND A PART" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <input className="tap w-full border-2 border-ink px-3 text-lg" placeholder="e.g. MC4, 20A RCBO, isolator" value={q} onChange={(e) => setQ(e.target.value)} data-testid="find-q" autoFocus />
        {error && <p className="mt-3 text-danger font-bold">{error}</p>}
        <ul className="mt-4 space-y-3" data-testid="find-results">
          {rows?.map((r) => (
            <li key={r.itemId} className="border-2 border-ink bg-white p-3">
              <p className="font-bold">{r.description}</p>
              {r.sku && <p className="text-xs text-muted">{r.sku}</p>}
              {r.places.length ? (
                <ul className="mt-2 space-y-1">
                  {r.places.map((p) => (
                    <li key={p.locationId} className="flex justify-between gap-2 text-sm">
                      <span>
                        <b>{p.kind === "workshop" ? "🏭 " : "🚐 "}{p.name}</b>
                        {p.driver && <span className="text-muted"> · {p.driver}</span>}
                      </span>
                      <span className="font-bold">{p.qty} {r.unit}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-muted">None on hand in the last counts.</p>
              )}
              {remind === r.itemId ? (
                <div className="mt-2 space-y-2 border-t-2 border-ink pt-2" data-testid="find-remind">
                  {placesFor(r).map((p) => (
                    <div key={p.id}>
                      <p className="text-xs font-bold">{p.id === "workshop" ? "🏭" : "🚐"} {p.name}</p>
                      <RemindButtons locationId={p.id} itemId={r.itemId} description={r.description} compact />
                    </div>
                  ))}
                </div>
              ) : (
                <button type="button" className="mt-2 text-sm underline font-bold" onClick={() => setRemind(r.itemId)} data-testid="find-remind-open">🔔 Ran out or running low?</button>
              )}
            </li>
          ))}
          {rows && !rows.length && <li className="text-muted">Nothing in the catalogue matches.</li>}
        </ul>
        <p className="mt-4 text-xs text-muted">Quantities are from each van's last count plus used/restocked since. Call the driver before you go.</p>
      </main>
    </>
  );
}
