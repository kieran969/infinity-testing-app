"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { kvGet, kvSet } from "@/lib/client/db";
import { fmtWhen, sendStock } from "@/lib/client/stock";
import type { PickLine, PickPlan } from "@/lib/stock/wholesaler";

const KEY = "wholesaler-plan";
const TICKS = "wholesaler-ticks";
const SRC: Record<PickLine["source"], string> = { kit: "job kit", "job material": "on the job", ai: "AI", reminder: "reminder" };
const fmtDay = (d: string) => new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-AU", { timeZone: "Australia/Perth", weekday: "short", day: "numeric", month: "short" });

function text(p: PickPlan): string {
  const out = [`Wholesaler list${p.van ? ` (${p.van.name})` : ""}, ${fmtDay(p.from)} to ${fmtDay(p.to)}`];
  for (const j of p.jobs) {
    const g = j.lines.filter((l) => l.grab > 0);
    out.push("", `Job ${j.jobNumber} · ${fmtDay(j.date)}`);
    for (const l of g) out.push(`- ${l.grab} ${l.unit === "each" ? "" : `${l.unit} `}${l.item || l.label}${l.check ? ` (check: ${l.check})` : ""}`);
    if (!g.length) out.push("- nothing extra");
  }
  if (p.reminders.length) out.push("", "Restock reminders", ...p.reminders.map((l) => `- ${l.grab} ${l.item}`));
  return out.join("\n");
}

/** "Heading to the wholesaler?": what to grab for your next jobs, vs what's on the van. Last list works offline. */
export default function WholesalerPage() {
  const [p, setP] = useState<PickPlan | null>(null);
  const [busy, setBusy] = useState(true);
  const [offline, setOffline] = useState(false);
  const [err, setErr] = useState("");
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState("");

  const load = useCallback(async (fresh = true) => {
    setBusy(true);
    setErr("");
    const cached = await kvGet<PickPlan>(KEY);
    if (cached && !p) setP(cached);
    setTicks((await kvGet<Record<string, boolean>>(TICKS)) || {});
    if (!fresh) return setBusy(false);
    try {
      const r = await fetch("/api/stock?op=wholesaler");
      if (r.status === 401) return void (location.href = "/?next=/stock/wholesaler");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not build the list.");
      setP(d);
      setOffline(false);
      await kvSet(KEY, d);
      if (!cached || cached.generatedAt.slice(0, 10) !== d.generatedAt.slice(0, 10)) {
        setTicks({});
        await kvSet(TICKS, {});
      }
    } catch (e) {
      setOffline(!navigator.onLine || !(e as Error).message);
      setErr(cached ? "" : (e as Error).message || "No signal and no saved list yet.");
      if (cached) setOffline(true);
    }
    setBusy(false);
  }, [p]);
  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tick = async (k: string) => {
    const next = { ...ticks, [k]: !ticks[k] };
    setTicks(next);
    await kvSet(TICKS, next);
  };
  const all = p ? [...p.jobs.flatMap((j) => j.lines.map((l) => ({ ...l, k: `${j.jobNumber}|${l.key}` }))), ...p.reminders.map((l) => ({ ...l, k: `rem|${l.key}` }))] : [];
  const ticked = all.filter((l) => ticks[l.k] && l.grab > 0);
  const toVan = ticked.filter((l) => l.itemId);

  const addToVan = async () => {
    if (!p?.van || !toVan.length) return;
    const merged = new Map<string, number>();
    for (const l of toVan) merged.set(l.itemId!, (merged.get(l.itemId!) || 0) + l.grab);
    const r = await sendStock(`Wholesaler: ${toVan.length} item(s) onto ${p.van.name}`, { op: "grabbed", locationId: p.van.id, lines: [...merged].map(([itemId, qty]) => ({ itemId, qty })) });
    if (!r.ok && !r.queued) return setMsg(r.data?.error || "Could not add to the van.");
    setMsg(r.queued ? `No signal: ${toVan.length} item(s) saved on the phone, they go onto ${p.van.name} when you're back online.` : `✓ Added ${toVan.length} item(s) to ${p.van.name} stock.`);
    const next = { ...ticks };
    for (const l of toVan) next[`done|${l.k}`] = true;
    setTicks(next);
    await kvSet(TICKS, next);
  };
  const share = async () => {
    if (!p) return;
    const t = text(p);
    try {
      if (navigator.share) await navigator.share({ title: "Wholesaler list", text: t });
      else {
        await navigator.clipboard.writeText(t);
        setMsg("Copied: paste it into a message or your notes.");
      }
    } catch {
      await navigator.clipboard?.writeText(t).catch(() => undefined);
      setMsg("Copied.");
    }
  };

  const Line = ({ l, k }: { l: PickLine; k: string }) => {
    const done = ticks[`done|${k}`];
    return (
      <li className={`border-2 p-2 bg-white ${l.grab > 0 ? "border-ink" : "border-black/20 opacity-70"}`} data-testid="pick-line">
        <label className="flex gap-2 items-start">
          {l.grab > 0 ? <input type="checkbox" className="mt-1 h-6 w-6 shrink-0" checked={!!ticks[k]} disabled={done} onChange={() => tick(k)} data-testid="pick-tick" /> : <span className="mt-1 w-6 text-center shrink-0">✓</span>}
          <span className="min-w-0 flex-1">
            <span className="flex justify-between gap-2">
              <b className="leading-tight">{l.item || l.label}</b>
              <span className="shrink-0 text-right font-bold" data-testid="pick-grab">{l.grab > 0 ? `grab ${l.grab}` : "have it"}</span>
            </span>
            <span className="block text-xs text-muted">
              need {l.need} {l.unit} · van {l.inVan == null ? (l.itemId ? "not counted" : "not on the van list") : l.inVan} · {SRC[l.source]}{done ? " · added to van ✓" : ""}
            </span>
            {l.item && l.label !== l.item && <span className="block text-xs">{l.label}</span>}
            {l.why && <span className="block text-xs mt-0.5">Why: {l.why}</span>}
            {l.check && <span className="block text-xs mt-1 bg-sun/50 border border-ink px-1" data-testid="pick-check">Check on site: {l.check}</span>}
          </span>
        </label>
      </li>
    );
  };

  return (
    <>
      <Header back="/stock" title="WHOLESALER LIST" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-40 space-y-3">
        <h1 className="text-xl font-bold">Heading to the wholesaler?</h1>
        {p && <p className="text-sm text-muted">Your jobs {fmtDay(p.from)} to {fmtDay(p.to)} (today + {p.days} working days){p.van ? `, checked against ${p.van.name}` : ""}. {p.note}</p>}
        {offline && p && <p className="border-2 border-amber-500 bg-amber-50 p-2 text-sm font-bold" data-testid="wholesaler-offline">No signal: this is the list from {fmtWhen(p.generatedAt)}.</p>}
        {busy && <p className="font-bold" data-testid="wholesaler-busy">Checking your jobs and van…</p>}
        {err && <p className="text-danger font-bold">{err}</p>}
        {p && !p.van && <p className="border-2 border-ink bg-white p-2 text-sm">No vehicle assigned to you, so this can't check van stock. Everything shows as "grab".</p>}
        {p && !p.jobs.length && !busy && <p className="border-2 border-ink bg-white p-3">No ServiceM8 jobs scheduled to you in that window.</p>}
        {p?.jobs.map((j) => (
          <section key={j.jobUuid} className="space-y-2" data-testid="pick-job">
            <div className="bg-ink text-white p-2">
              <p className="font-bold">Job {j.jobNumber} · {fmtDay(j.date)}</p>
              <p className="text-xs text-white/80">{j.types.length ? j.types.map((t) => t.replace(/_/g, " ")).join(" + ") : "no job kit"}{j.title ? ` · ${j.title}` : ""}</p>
            </div>
            {j.summary && <p className="text-sm border-l-4 border-sun pl-2">{j.summary}</p>}
            {j.equipment.length > 0 && <p className="text-xs text-muted">Main equipment (delivered): {j.equipment.join("; ")}</p>}
            <ul className="space-y-1">{j.lines.map((l) => <Line key={l.key} l={l} k={`${j.jobNumber}|${l.key}`} />)}</ul>
            {j.caveats.map((c, i) => <p key={i} className="text-xs bg-amber-50 border border-amber-500 p-1">⚠ {c}</p>)}
            <Link href={`/jobs/${j.jobUuid}/brief`} className="text-xs underline">Open the job brief</Link>
          </section>
        ))}
        {p && p.reminders.length > 0 && (
          <section className="space-y-1" data-testid="pick-reminders">
            <div className="bg-danger text-white p-2 font-bold">🔔 Restock reminders on your van</div>
            <ul className="space-y-1">{p.reminders.map((l) => <Line key={l.key} l={l} k={`rem|${l.key}`} />)}</ul>
          </section>
        )}
        {p && <p className="text-[11px] text-muted">Read-only from ServiceM8. The app never orders from or contacts a supplier, and shows no prices.</p>}
      </main>
      {p && (
        <div className="fixed bottom-0 inset-x-0 bg-white border-t-2 border-ink p-3 safe-bottom z-30">
          <div className="max-w-lg mx-auto space-y-2">
            {msg && <p className="text-sm font-bold" data-testid="wholesaler-msg">{msg}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="tap bg-sun border-2 border-ink font-bold disabled:opacity-50" disabled={!p.van || !toVan.length} onClick={addToVan} data-testid="grabbed-add">✓ Got {toVan.length}: add to van</button>
              <button type="button" className="tap bg-white border-2 border-ink font-bold" onClick={share} data-testid="wholesaler-share">Share / copy list</button>
            </div>
            <button type="button" className="text-xs underline" onClick={() => load(true)}>Refresh from ServiceM8</button>
          </div>
        </div>
      )}
    </>
  );
}
