"use client";

import { useEffect, useMemo, useState } from "react";
import { RemindButtons } from "@/components/stock/Remind";
import { Stepper, VanShell } from "@/components/stock/VanShell";
import { kvDel, kvGet, kvSet } from "@/lib/client/db";
import { sendStock, type MyVan } from "@/lib/client/stock";

type Result = { varianceQty: number; baseline: boolean; lines: { itemId: string; description: string; unit: string; expected: number | null; counted: number; variance: number; value: number | null }[]; missingValue?: number };

/** "Count my van": items in shelf/bin order, big +/− buttons, quick search, sign-off. Works offline (draft kept on the phone). */
export default function CountPage() {
  return <VanShell title="COUNT MY VAN">{(d, reload) => <Count d={d} reload={reload} />}</VanShell>;
}

function Count({ d, reload }: { d: MyVan & { van: NonNullable<MyVan["van"]> }; reload: () => void }) {
  const draftKey = `stock-count-draft:${d.van.id}`;
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    kvGet<Record<string, number>>(draftKey).then((c) => {
      if (c) setCounts(c);
    });
  }, [draftKey]);
  const set = (id: string, v: number) => {
    const next = { ...counts, [id]: v };
    setCounts(next);
    kvSet(draftKey, next).catch(() => undefined);
  };
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return d.pars.filter((p) => words.every((w) => `${p.description} ${p.sku} ${p.bin} ${p.category}`.toLowerCase().includes(w)));
  }, [d.pars, q]);
  const done = Object.keys(counts).length;

  if (result) {
    const off = result.lines.filter((l) => l.variance !== 0);
    return (
      <div data-testid="count-result">
        <h1 className="text-2xl font-bold">Count saved ✓</h1>
        <p className="text-sm">{result.lines.length} items counted{result.baseline ? " (first count: this sets the starting stock)" : ""}.</p>
        {off.length > 0 ? (
          <>
            <h2 className="mt-4 font-bold">Different from expected</h2>
            <p className="text-xs text-muted">Expected = last count + restocks − what was used. The office reviews these.</p>
            <ul className="mt-2 divide-y-2 divide-ink/10 border-2 border-ink bg-white">
              {off.map((l) => (
                <li key={l.itemId} className="p-2 flex justify-between gap-2 text-sm">
                  <span>{l.description}</span>
                  <span className={`font-bold shrink-0 ${l.variance < 0 ? "text-danger" : "text-ok"}`}>
                    {l.variance > 0 ? "+" : ""}{l.variance} {l.unit} <span className="text-muted font-normal">(exp {l.expected})</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          !result.baseline && <p className="mt-3 font-bold text-ok">Everything matched. 👍</p>
        )}
        <a href="/stock" className="mt-4 tap grid place-items-center bg-sun font-bold">Done</a>
      </div>
    );
  }

  const submit = async () => {
    if (!done) return setMsg("Count at least one item.");
    if (!name.trim()) return setMsg("Type your name to sign off the count.");
    setBusy(true);
    setMsg("");
    const r = await sendStock(`Count ${d.van.name}`, { op: "count", locationId: d.van.id, signedName: name.trim(), counts: Object.entries(counts).map(([itemId, qty]) => ({ itemId, qty })) });
    setBusy(false);
    if (r.queued) {
      await kvDel(draftKey);
      setMsg("No signal: the count is saved on the phone and will send when you're back online.");
      setCounts({});
      return;
    }
    if (!r.ok) return setMsg(r.data?.error || "Could not save the count.");
    await kvDel(draftKey);
    setResult(r.data as unknown as Result);
    reload();
  };

  return (
    <div data-testid="count-screen">
      <div className="sticky top-14 z-20 bg-paper pb-2 -mx-4 px-4 pt-1">
        <div className="flex justify-between items-baseline">
          <h1 className="text-xl font-bold">{d.van.name}</h1>
          <span className="text-sm font-bold" data-testid="count-progress">{done}/{d.pars.length} counted</span>
        </div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Quick search, e.g. mc4, rcbo, L2" className="mt-1 w-full border-2 border-ink p-3 text-base" data-testid="count-search" />
      </div>
      {!d.pars.length && <p className="mt-3">No items on this van's list yet. The office sets them up.</p>}
      <ul className="space-y-2 mt-2">
        {list.map((p, i) => {
          const newBin = p.bin && (i === 0 || list[i - 1].bin !== p.bin);
          return (
            <li key={p.itemId}>
              {newBin && <div className="mt-3 mb-1 text-xs font-bold tracking-widest bg-ink text-sun inline-block px-2 py-0.5">{p.bin}</div>}
              <div className={`flex items-center gap-2 border-2 p-2 bg-white ${counts[p.itemId] != null ? "border-ok" : "border-ink"}`} data-testid="count-row">
                <div className="min-w-0 flex-1">
                  <div className="font-bold leading-tight text-sm">{p.description}</div>
                  <div className="text-xs text-muted">
                    {p.bin ? `${p.bin} · ` : ""}min {p.min} · target {p.target} {p.unit}
                    {p.qty != null ? ` · last ${p.qty}` : ""}
                  </div>
                </div>
                <Stepper value={counts[p.itemId] ?? null} onChange={(v) => set(p.itemId, v)} step={p.unit === "m" ? 5 : 1} />
              </div>
              {(counts[p.itemId] === 0 || (counts[p.itemId] != null && p.min > 0 && counts[p.itemId]! < p.min)) && (
                <div className="border-2 border-t-0 border-ink bg-amber-50 p-2" data-testid="count-remind">
                  <p className="text-xs mb-1">{counts[p.itemId] === 0 ? "None left" : "Under min"}: a restock reminder starts when you sign off. Or set one now:</p>
                  <RemindButtons locationId={d.van.id} itemId={p.itemId} description={p.description} compact />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="fixed bottom-0 inset-x-0 bg-white border-t-2 border-ink p-3 safe-bottom z-30">
        <div className="max-w-lg mx-auto space-y-2">
          {msg && <p className="text-sm font-bold" data-testid="count-msg">{msg}</p>}
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (sign-off)" className="flex-1 border-2 border-ink p-2" data-testid="count-name" autoComplete="name" />
            <button className="tap px-4 bg-sun border-2 border-ink font-bold disabled:opacity-50" disabled={busy} onClick={submit} data-testid="count-submit">
              {busy ? "Saving…" : `Sign off ${done}`}
            </button>
          </div>
          <p className="text-[11px] text-muted">Items you don't touch aren't counted. Your draft stays on the phone until you sign off.</p>
        </div>
      </div>
    </div>
  );
}
