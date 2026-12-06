"use client";

import { useState } from "react";
import { VanItemPick } from "@/components/stock/ItemPick";
import { VanShell } from "@/components/stock/VanShell";
import { sendStock, type MyVan } from "@/lib/client/stock";

/** Stockout: had to leave site or do a supplier run because something wasn't on the van. Feeds the lost-output report. */
export default function StockoutPage() {
  return <VanShell title="STOCKOUT">{(d) => <Stockout d={d} />}</VanShell>;
}

const KINDS = [
  { k: "supplier-run", label: "Supplier run" },
  { k: "left-site", label: "Back to workshop" },
  { k: "other", label: "Other / waited" },
] as const;

function Stockout({ d }: { d: MyVan & { van: NonNullable<MyVan["van"]> } }) {
  const [itemId, setItemId] = useState("");
  const [text, setText] = useState("");
  const [job, setJob] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]["k"]>("supplier-run");
  const [minutes, setMinutes] = useState("");
  const [msg, setMsg] = useState("");
  const save = async () => {
    if (!itemId && !text.trim()) return setMsg("What wasn't on the van?");
    const r = await sendStock("Stockout", { op: "stockout", locationId: d.van.id, itemId: itemId || null, itemText: itemId ? "" : text.trim(), jobNumber: job, kind, minutes: minutes ? Number(minutes) : null });
    if (r.queued) setMsg("Saved on the phone; sends when you're back online.");
    else if (!r.ok) return setMsg(r.data?.error || "Could not save.");
    else setMsg("Logged. Thanks: this helps us stock the van properly.");
    setItemId("");
    setText("");
    setMinutes("");
  };
  return (
    <div className="space-y-3" data-testid="stockout-screen">
      <h1 className="text-xl font-bold">Something wasn't on the van</h1>
      <p className="text-sm text-muted">Log it so the office can add it to the van list. Takes 10 seconds.</p>
      <VanItemPick pars={d.pars} value={itemId} onPick={setItemId} allowFree free={text} onFree={setText} />
      <input value={job} onChange={(e) => setJob(e.target.value)} placeholder="Job #" inputMode="numeric" className="w-full border-2 border-ink p-3" data-testid="stockout-job" />
      <div className="grid grid-cols-3 gap-2">
        {KINDS.map((x) => (
          <button key={x.k} type="button" onClick={() => setKind(x.k)} className={`tap border-2 border-ink text-sm font-bold ${kind === x.k ? "bg-ink text-sun" : "bg-white"}`}>{x.label}</button>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap">
        {[15, 30, 45, 60, 90].map((m) => (
          <button key={m} type="button" onClick={() => setMinutes(String(m))} className={`px-3 py-2 border-2 border-ink font-bold ${minutes === String(m) ? "bg-ink text-sun" : "bg-white"}`}>{m}m</button>
        ))}
        <input value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} placeholder="mins lost" inputMode="numeric" className="w-24 border-2 border-ink p-2" />
      </div>
      <button type="button" onClick={save} className="w-full tap bg-sun border-2 border-ink font-bold text-lg" data-testid="stockout-save">Log stockout</button>
      {msg && <p className="text-sm font-bold" data-testid="stockout-msg">{msg}</p>}
    </div>
  );
}
