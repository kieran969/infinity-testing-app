"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { PushBanner } from "@/components/stock/Remind";
import { kvGet, kvSet } from "@/lib/client/db";
import { flushStockQueue, fmtWhen, sendStock, stockQueue } from "@/lib/client/stock";

export type Reminder = {
  id: string; locationId: string; locationName: string; locationKind: string; itemId: string; description: string; unit: string;
  kind: "out" | "low"; source: string; status: "open" | "ordered" | "restocked" | "cancelled"; createdAt: string; createdByName: string; driverName: string;
  note: string; qty: number | null; min: number; target: number; need: number; pausedUntil: string | null; orderPo: string | null;
  resolvedAt: string | null; resolvedByName: string; resolvedQty: number | null;
};
type Data = { admin: boolean; van: { id: string; name: string } | null; reminders: Reminder[]; closed: Reminder[]; schedule: { enabled: boolean; intervalHours: number; startHour: number; endHour: number; days: number[] } };
const KEY = "stock-reminders";
const hr = (h: number) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const plusDays = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

/** Restock reminders: what's run out or low, repeating until someone marks it restocked or ordered. Works offline. */
export default function RemindersPage() {
  const [d, setD] = useState<Data | null>(null);
  const [offline, setOffline] = useState(false);
  const [done, setDone] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<{ id: string; mode: "restocked" | "ordered" } | null>(null);
  const [qty, setQty] = useState("");
  const [until, setUntil] = useState(plusDays(3));
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      await flushStockQueue();
      const r = await fetch("/api/stock?op=reminders");
      if (r.status === 401) return void (location.href = "/?next=/stock/reminders");
      if (!r.ok) throw new Error();
      const data = (await r.json()) as Data;
      await kvSet(KEY, data);
      setD(data);
      setOffline(false);
      setDone({});
    } catch {
      setD((await kvGet<Data>(KEY)) || { admin: false, van: null, reminders: [], closed: [], schedule: { enabled: true, intervalHours: 2, startHour: 7, endHour: 17, days: [0, 1, 2, 3, 4] } });
      setOffline(true);
      const q = await stockQueue();
      setDone(Object.fromEntries(q.filter((x) => x.body.op === "resolve-reminder").map((x) => [String(x.body.id), "waiting to send"])));
    }
  }, []);
  useEffect(() => {
    void load();
    const on = () => void load();
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [load]);

  const resolve = async (r: Reminder, action: "restocked" | "ordered") => {
    const body: Record<string, unknown> & { op: string } = { op: "resolve-reminder", id: r.id, action };
    if (action === "restocked" && qty.trim() !== "") body.qty = Number(qty);
    if (action === "ordered") body.until = until;
    const res = await sendStock(`${action === "ordered" ? "Ordered" : "Restocked"}: ${r.description}`, body);
    setOpen(null);
    setQty("");
    if (!res.ok && !res.queued) return setMsg(res.data?.error || "Could not save.");
    setDone((x) => ({ ...x, [r.id]: res.queued ? "saved on the phone, sends when online" : action === "ordered" ? `ordered, paused until ${until}` : "restocked" }));
    setMsg(res.queued ? "No signal: saved on the phone. It closes for everyone once it sends." : action === "ordered" ? `Paused until ${until}. It starts reminding again then if it's not restocked.` : "Closed for everyone. Thanks!");
    if (!res.queued) setTimeout(() => void load(), 600);
  };

  const list = d?.reminders || [];
  const openList = list.filter((r) => r.status === "open" && !done[r.id]);
  const ordered = list.filter((r) => r.status === "ordered" && !done[r.id]);
  const s = d?.schedule;

  const Card = ({ r }: { r: Reminder }) => (
    <li className={`border-2 bg-white p-3 ${r.kind === "out" ? "border-danger" : "border-ink"}`} data-testid="reminder-card">
      <div className="flex justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold leading-tight">{r.description}</p>
          <p className="text-xs text-muted">{r.locationKind === "workshop" ? "🏭" : "🚐"} {r.locationName}{r.driverName ? ` · ${r.driverName}` : ""}</p>
        </div>
        <span className={`shrink-0 h-fit text-xs font-bold px-2 py-0.5 ${r.kind === "out" ? "bg-danger text-white" : "bg-sun"}`}>{r.kind === "out" ? "RAN OUT" : "LOW"}</span>
      </div>
      <p className="text-xs mt-1">
        {r.qty == null ? "not counted" : `have ${r.qty}`}{r.min ? ` · min ${r.min}` : ""} · grab {r.need} {r.unit === "each" ? "" : r.unit} · {r.source === "auto" ? "from the stock count" : `${r.createdByName || "someone"}`} {fmtWhen(r.createdAt)}
      </p>
      {r.note && <p className="text-xs text-muted">{r.note}</p>}
      {r.status === "ordered" && <p className="text-xs font-bold mt-1" data-testid="reminder-ordered">📦 Ordered{r.orderPo ? ` (${r.orderPo})` : ""}: paused until {r.pausedUntil}</p>}
      {open?.id === r.id ? (
        <div className="mt-2 border-t-2 border-ink pt-2 space-y-2" data-testid="resolve-panel">
          {open.mode === "restocked" ? (
            <>
              <label className="block text-sm font-bold">How many on the {r.locationKind === "workshop" ? "shelf" : "van"} now? <span className="font-normal text-muted">(optional: updates the stock count)</span>
                <input inputMode="decimal" className="mt-1 w-full border-2 border-ink p-2" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))} placeholder={String(r.target || "")} data-testid="resolve-qty" />
              </label>
              <button type="button" className="tap w-full bg-ok text-white font-bold border-2 border-ink" onClick={() => resolve(r, "restocked")} data-testid="resolve-confirm">✓ Restocked{qty ? `: now have ${qty}` : ""}</button>
            </>
          ) : (
            <>
              <label className="block text-sm font-bold">Expected by (pauses the reminder until then)
                <input type="date" className="mt-1 w-full border-2 border-ink p-2" value={until} min={plusDays(1)} onChange={(e) => setUntil(e.target.value)} data-testid="resolve-until" />
              </label>
              <button type="button" className="tap w-full bg-ink text-sun font-bold" onClick={() => resolve(r, "ordered")} data-testid="resolve-ordered-confirm">📦 Ordered: pause until {until}</button>
            </>
          )}
          <button type="button" className="text-sm underline" onClick={() => setOpen(null)}>Cancel</button>
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" className="tap bg-ok text-white font-bold border-2 border-ink" onClick={() => { setOpen({ id: r.id, mode: "restocked" }); setQty(""); }} data-testid="resolve-restocked">✓ Restocked</button>
          <button type="button" className="tap bg-white font-bold border-2 border-ink" onClick={() => { setOpen({ id: r.id, mode: "ordered" }); setUntil(plusDays(3)); }} data-testid="resolve-ordered">📦 Ordered</button>
        </div>
      )}
    </li>
  );

  return (
    <>
      <Header back="/home" title="RESTOCK REMINDERS" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16 space-y-3">
        <PushBanner />
        {offline && <p className="border-2 border-amber-500 bg-amber-50 p-2 text-sm font-bold" data-testid="reminders-offline">No signal: showing the list as last loaded. Anything you mark sends when you're back online.</p>}
        {msg && <p className="border-2 border-ok bg-green-50 p-2 text-sm font-bold" role="status" data-testid="reminders-msg">{msg}</p>}
        {s && <p className="text-xs text-muted" data-testid="reminders-schedule">{s.enabled ? `Reminds every ${s.intervalHours} hour${s.intervalHours === 1 ? "" : "s"}, ${hr(s.startHour)}–${hr(s.endHour)} Perth, ${s.days.map((x) => DAYS[x]).join(", ")}, until it's restocked or ordered.` : "Repeating pushes are off (office setting). The list still works."}</p>}
        {!d && <p>Loading…</p>}
        {d && (
          <>
            <h1 className="text-xl font-bold">{openList.length ? `${openList.length} to restock` : "Nothing to restock 👍"}</h1>
            <ul className="space-y-2" data-testid="reminders-open">{openList.map((r) => <Card key={r.id} r={r} />)}</ul>
            {ordered.length > 0 && (
              <>
                <h2 className="font-bold mt-4">On order (paused)</h2>
                <ul className="space-y-2">{ordered.map((r) => <Card key={r.id} r={r} />)}</ul>
              </>
            )}
            {Object.keys(done).length > 0 && (
              <ul className="text-sm space-y-1" data-testid="reminders-done">
                {list.filter((r) => done[r.id]).map((r) => <li key={r.id}>✓ {r.description}: {done[r.id]}</li>)}
              </ul>
            )}
            {d.closed.length > 0 && (
              <details className="mt-4">
                <summary className="font-bold text-sm">Recently closed</summary>
                <ul className="mt-1 text-xs space-y-1">
                  {d.closed.map((r) => <li key={r.id}>{r.status === "restocked" ? "✓" : "✗"} {r.description} · {r.locationName} · {r.resolvedByName || "office"} {fmtWhen(r.resolvedAt)}{r.resolvedQty != null ? ` · now ${r.resolvedQty}` : ""}</li>)}
                </ul>
              </details>
            )}
            <p className="text-xs text-muted">To add one: My van → Used stock (tap the item), the Friday count, or Find a part. Items that hit 0 or drop below min are added automatically.</p>
            <div className="flex gap-3 text-sm font-bold underline">
              {d.van && <Link href="/stock/used">Used stock</Link>}
              {d.admin && <Link href="/admin/stock/reminders">Office: reminder settings</Link>}
              {d.admin && <Link href="/admin/stock">Restock list & orders</Link>}
            </div>
          </>
        )}
      </main>
    </>
  );
}
