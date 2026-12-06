"use client";

import { useEffect, useState } from "react";
import { Header } from "@/components/Header";

type Place = { locationId: string; name: string; kind: string; driver: string; qty: number; countedAt: string | null };
type Row = { itemId: string; sku: string; description: string; unit: string; places: Place[] };

/** Find a part: which van or the workshop has it, by current count, with the van's driver. */
export default function FindPartPage() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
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
            </li>
          ))}
          {rows && !rows.length && <li className="text-muted">Nothing in the catalogue matches.</li>}
        </ul>
        <p className="mt-4 text-xs text-muted">Quantities are from each van's last count plus used/restocked since. Call the driver before you go.</p>
      </main>
    </>
  );
}
