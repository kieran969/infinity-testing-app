"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { btn, btnSun, card, Err, money, office, OfficeShell, Ok, useOffice, type Loc } from "@/components/stock/Office";

type Line = { locationId: string; locationName: string; kind: string; itemId: string; sku: string; description: string; unit: string; qty: number | null; min: number; target: number; need: number; supplier: string; price: number | null; onOrder: number; suggested: boolean; reminder?: { id: string; kind: "out" | "low"; status: string } | null };
type Pick = {
  vans: { locationId: string; locationName: string; lines: { itemId: string; description: string; unit: string; bin: string; qty: number | null; min: number; target: number; need: number; workshopQty: number | null; usedRecently: number }[] }[];
  workshopShort: { itemId: string; description: string; unit: string; workshopQty: number; picks: number; supplier: string; orderQty: number }[];
};
type Overview = { locations: Loc[]; restock: Line[]; suppliers: { name: string }[]; settings: { workshopAddress: string }; pendingCount: number; unmatchedCount: number };

/** Restock dashboard: everything under min across locations. Vans restock from the Workshop; the Workshop orders from suppliers. */
export default function RestockDashboard() {
  const ov = useOffice<Overview>("overview");
  const pk = useOffice<Pick>("picklist");
  const { data, error } = ov;
  const reload = () => {
    ov.reload();
    pk.reload();
  };
  const [sel, setSel] = useState<Record<string, { qty: number; supplier: string }>>({});
  const [delivery, setDelivery] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [created, setCreated] = useState<{ id: string; po: string; supplier: string; total: number }[]>([]);
  const groups = useMemo(() => {
    const m = new Map<string, Line[]>();
    for (const l of data?.restock || []) m.set(l.locationId, [...(m.get(l.locationId) || []), l]);
    return [...m.entries()].sort(([a], [b]) => (a === "workshop" ? -1 : b === "workshop" ? 1 : a.localeCompare(b)));
  }, [data]);
  const key = (l: Line) => `${l.locationId}|${l.itemId}`;
  const picked = Object.entries(sel);
  const toggle = (l: Line) => {
    const k = key(l);
    const next = { ...sel };
    if (next[k]) delete next[k];
    else next[k] = { qty: Math.max(0, l.need - (l.kind === "workshop" ? l.onOrder : 0)) || l.need, supplier: l.supplier };
    setSel(next);
  };
  const createOrders = async () => {
    setErr("");
    const lines = picked.map(([k, v]) => ({ itemId: k.split("|")[1], qty: v.qty, supplier: v.supplier }));
    const r = await office("create-orders", { lines, delivery });
    if (!r.ok) return setErr(r.data.error || "Could not create orders.");
    setCreated(r.data as unknown as { id: string; po: string; supplier: string; total: number }[]);
    setSel({});
    setMsg("");
    reload();
  };
  const orderShort = async () => {
    const r = await office("create-orders", { lines: (pk.data?.workshopShort || []).filter((w) => w.orderQty > 0).map((w) => ({ itemId: w.itemId, qty: w.orderQty })), delivery });
    if (!r.ok) return setErr(r.data.error || "Could not create orders.");
    setCreated(r.data as unknown as { id: string; po: string; supplier: string; total: number }[]);
    reload();
  };
  const restockVan = async (locId: string, lines: { itemId: string; need: number }[]) => {
    const r = await office("transfer", { fromId: "workshop", toId: locId, lines: lines.map((l) => ({ itemId: l.itemId, qty: l.need })) });
    setMsg(r.ok ? "Restock sent to the van: the tech confirms what they got on their phone." : "");
    setErr(r.ok ? "" : r.data.error || "Could not create the restock.");
    reload();
  };
  const suppliers = data?.suppliers.map((s) => s.name) || [];
  return (
    <OfficeShell title="Restock" wide>
      <Err msg={error || err} />
      <Ok msg={msg} />
      {data && (data.pendingCount > 0 || data.unmatchedCount > 0) && (
        <Link href="/admin/stock/usage" className="block mb-3 border-2 border-ink bg-sun/40 p-2 text-sm font-bold">
          ServiceM8 usage: {data.pendingCount} deduction(s) to confirm, {data.unmatchedCount} material name(s) to map →
        </Link>
      )}
      <section id="pick" className="mb-5" data-testid="pick-list">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-lg">Tomorrow's restock pick list</h2>
          <button className={btn} onClick={() => window.print()}>Print</button>
        </div>
        <p className="text-xs text-muted">Van lines at or below min (after anything already sent). Pick from the Workshop, then "Send to van": the tech confirms what they got.</p>
        {pk.data && !pk.data.vans.length && <p className={`${card} mt-1 text-sm`}>Nothing to pick. 👍</p>}
        <div className="grid md:grid-cols-2 gap-3 mt-2">
          {pk.data?.vans.map((v) => (
            <div key={v.locationId} className={card}>
              <div className="flex justify-between items-center"><b>{v.locationName}</b><button className={btnSun} onClick={() => restockVan(v.locationId, v.lines.map((l) => ({ itemId: l.itemId, need: l.need })))} data-testid="pick-send">Send to van</button></div>
              <ul className="text-sm mt-1">
                {v.lines.map((l) => (
                  <li key={l.itemId} className="flex justify-between gap-2 border-t border-ink/10 py-0.5">
                    <span>☐ <b>{l.need}</b> × {l.description}{l.unit !== "each" ? ` (${l.unit})` : ""}{l.usedRecently > 0 ? <span className="text-xs text-muted"> · used {l.usedRecently} lately</span> : null}</span>
                    <span className={`text-xs shrink-0 ${l.workshopQty == null || l.workshopQty < l.need ? "text-danger font-bold" : "text-muted"}`}>ws {l.workshopQty ?? 0}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {pk.data && pk.data.workshopShort.length > 0 && (
          <div className={`${card} mt-3 border-danger`} data-testid="workshop-short">
            <div className="flex justify-between items-center gap-2">
              <b>Workshop will be at/below min after picking: order these</b>
              <button className={btnSun} onClick={() => orderShort()} data-testid="order-short">Create supplier orders</button>
            </div>
            <ul className="text-sm mt-1">
              {pk.data.workshopShort.map((w) => <li key={w.itemId} className="border-t border-ink/10 py-0.5">{w.orderQty} × {w.description} <span className="text-xs text-muted">· has {w.workshopQty}, picking {w.picks} · {w.supplier || "no supplier"}</span></li>)}
            </ul>
          </div>
        )}
      </section>
      {created.length > 0 && (
        <div className={`${card} mb-3`} data-testid="orders-created">
          <b>Draft orders created:</b>
          <ul className="mt-1 text-sm">
            {created.map((o) => (
              <li key={o.id}>
                <Link className="underline font-bold" href={`/admin/stock/orders/${o.id}`}>{o.po}</Link> · {o.supplier} · {money(o.total)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(data?.restock || []).some((l) => l.reminder?.status === "open") && (
        <div className={`${card} mb-3 flex items-center justify-between gap-2`} data-testid="reminders-to-order">
          <span className="text-sm"><b>🔔 {(data?.restock || []).filter((l) => l.reminder?.status === "open").length} open restock reminder(s)</b> are on this list. Ordering them pauses the reminder until the order is due; receiving it closes it.</span>
          <span className="flex gap-2 shrink-0">
            <button className={btnSun} onClick={() => { const next = { ...sel }; for (const l of data!.restock) if (l.reminder?.status === "open" && !next[key(l)]) next[key(l)] = { qty: l.need, supplier: l.supplier }; setSel(next); }} data-testid="select-reminders">Add to order</button>
            <Link className={btn} href="/admin/stock/reminders">Settings</Link>
          </span>
        </div>
      )}
      {data && !data.restock.length && <p className={card}>Nothing is under min. (Items need a par and a count before they show here.)</p>}
      {groups.map(([locId, lines]) => (
        <section key={locId} className="mb-4" data-testid="restock-group">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-bold text-lg">{lines[0].locationName} <span className="text-sm text-muted">({lines.length} under min)</span></h2>
            {lines[0].kind === "van" && (
              <button className={btn} onClick={() => restockVan(locId, lines)} data-testid="restock-van">Restock van from Workshop</button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white border-2 border-ink">
              <thead className="bg-paper text-left">
                <tr>
                  <th className="p-1"></th><th className="p-1">Item</th><th className="p-1 text-right">Have</th><th className="p-1 text-right">Min/Target</th><th className="p-1 text-right">Need</th><th className="p-1">Supplier</th><th className="p-1 text-right">Price</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const s = sel[key(l)];
                  return (
                    <tr key={l.itemId} className="border-t border-ink/10 align-top">
                      <td className="p-1"><input type="checkbox" checked={Boolean(s)} onChange={() => toggle(l)} className="w-5 h-5" aria-label={`Order ${l.description}`} /></td>
                      <td className="p-1">
                        {l.description}
                        {l.suggested && <span className="ml-1 text-[10px] bg-sun px-1">suggested</span>}
                        {l.reminder && <span className={`ml-1 text-[10px] px-1 font-bold ${l.reminder.status === "ordered" ? "bg-paper border border-ink" : "bg-danger text-white"}`} data-testid="restock-reminder-tag">🔔 {l.reminder.status === "ordered" ? "ordered" : l.reminder.kind === "out" ? "ran out" : "low"}</span>}
                        <span className="block text-xs text-muted">{l.sku}{l.onOrder ? ` · ${l.onOrder} on order` : ""}</span>
                      </td>
                      <td className="p-1 text-right">{l.qty ?? "?"}</td>
                      <td className="p-1 text-right">{l.min}/{l.target}</td>
                      <td className="p-1 text-right">
                        {s ? <input className="w-16 border border-ink p-0.5 text-right" value={s.qty} onChange={(e) => setSel({ ...sel, [key(l)]: { ...s, qty: Number(e.target.value) || 0 } })} /> : <b>{l.need}</b>} {l.unit}
                      </td>
                      <td className="p-1">
                        {s ? (
                          <input list="suppliers" className="w-36 border border-ink p-0.5" value={s.supplier} onChange={(e) => setSel({ ...sel, [key(l)]: { ...s, supplier: e.target.value } })} placeholder="supplier" />
                        ) : (
                          l.supplier || <span className="text-muted">none set</span>
                        )}
                      </td>
                      <td className="p-1 text-right">{money(l.price)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <datalist id="suppliers">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
      {picked.length > 0 && (
        <div className="sticky bottom-0 bg-white border-2 border-ink p-3 flex flex-wrap gap-2 items-center shadow-card" data-testid="order-bar">
          <b>{picked.length} line(s)</b>
          <input value={delivery} onChange={(e) => setDelivery(e.target.value)} placeholder={`Deliver to (default: Workshop${data?.settings.workshopAddress ? " – " + data.settings.workshopAddress : ""})`} className="flex-1 min-w-48 border-2 border-ink p-2 text-sm" />
          <button className={btnSun} onClick={createOrders} data-testid="create-orders">Create orders (grouped by supplier)</button>
        </div>
      )}
    </OfficeShell>
  );
}
