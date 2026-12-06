"use client";

import { useState } from "react";
import { Stepper, VanShell } from "@/components/stock/VanShell";
import { sendStock, fmtWhen, type MyVan } from "@/lib/client/stock";

/** Restock confirm: the tech confirms what actually came from the workshop (moves stock workshop → van). */
export default function RestockPage() {
  return <VanShell title="RESTOCK">{(d, reload) => <Restock d={d} reload={reload} />}</VanShell>;
}

function Restock({ d, reload }: { d: MyVan & { van: NonNullable<MyVan["van"]> }; reload: () => void }) {
  const [got, setGot] = useState<Record<string, Record<string, number>>>({});
  const [msg, setMsg] = useState("");
  if (!d.transfers.length) return <p data-testid="restock-none">No restock waiting for {d.van.name}.</p>;
  return (
    <div className="space-y-4" data-testid="restock-screen">
      {d.transfers.map((t) => {
        const g = got[t.id] || {};
        const confirm = async () => {
          const r = await sendStock("Restock confirm", { op: "confirm-transfer", id: t.id, lines: t.lines.map((l) => ({ itemId: l.itemId, qty: g[l.itemId] ?? l.qty })) });
          setMsg(r.queued ? "Saved on the phone; sends when you're back online." : r.ok ? "Restock confirmed ✓" : r.data?.error || "Could not confirm.");
          reload();
        };
        return (
          <section key={t.id} className="border-2 border-ink bg-white p-3">
            <h2 className="font-bold">From the workshop · {fmtWhen(t.createdAt)}</h2>
            {t.note && <p className="text-sm">{t.note}</p>}
            <ul className="mt-2 space-y-2">
              {t.lines.map((l) => (
                <li key={l.itemId} className="flex items-center gap-2">
                  <span className="flex-1 text-sm font-bold">{l.description} <span className="text-muted font-normal">sent {l.qty} {l.unit}</span></span>
                  <Stepper value={g[l.itemId] ?? l.qty} onChange={(v) => setGot({ ...got, [t.id]: { ...g, [l.itemId]: v } })} />
                </li>
              ))}
            </ul>
            <button onClick={confirm} className="mt-3 w-full tap bg-sun border-2 border-ink font-bold" data-testid="restock-confirm">Confirm what I got</button>
          </section>
        );
      })}
      {msg && <p className="font-bold">{msg}</p>}
    </div>
  );
}
