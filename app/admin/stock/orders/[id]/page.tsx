"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { mailtoFor } from "@/lib/stock/mailto";
import { btn, btnSun, card, CatalogueSearch, Err, money, office, OfficeShell, Ok, useOffice } from "@/components/stock/Office";

type Line = { id: number; itemId: string; sku: string; description: string; unit: string; qty: number; price: number | null; receivedQty: number };
type Order = { id: string; po: string; supplier: string; status: string; delivery: string; notes: string; createdAt: string; sentAt: string | null; lines: Line[]; total: number };
type Data = { order: Order; suppliers: { name: string; email: string; account: string }[] };

/** One PO: edit (draft), PDF/CSV, Email supplier (mailto draft, the app never sends), mark sent, receive into the Workshop. */
export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useOffice<Data>("order", `id=${encodeURIComponent(id)}`);
  const [recv, setRecv] = useState<Record<number, number>>({});
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const o = data?.order;
  const sup = data?.suppliers.find((s) => s.name === o?.supplier);
  const act = async (op: string, body: Record<string, unknown>, ok: string) => {
    const r = await office(op, { id: o!.id, ...body });
    setErr(r.ok ? "" : r.data.error || "Could not save.");
    setMsg(r.ok ? ok : "");
    reload();
  };
  return (
    <OfficeShell title={o ? `${o.po} · ${o.supplier}` : "Order"}>
      <Err msg={error || err} />
      <Ok msg={msg} />
      {o && (
        <div className="space-y-3" data-testid="order-detail">
          <div className={`${card} text-sm space-y-1`}>
            <div>Status: <b data-testid="order-status">{o.status.replace("_", " ")}</b>{o.sentAt ? ` · sent ${new Date(o.sentAt).toLocaleDateString("en-AU", { timeZone: "Australia/Perth" })}` : ""}</div>
            <label className="block">Deliver to
              <input defaultValue={o.delivery} onBlur={(e) => e.target.value !== o.delivery && act("order", { delivery: e.target.value }, "Delivery saved.")} className="w-full border-2 border-ink p-1" />
            </label>
            <label className="block">Notes for supplier
              <input defaultValue={o.notes} onBlur={(e) => e.target.value !== o.notes && act("order", { notes: e.target.value }, "Notes saved.")} className="w-full border-2 border-ink p-1" />
            </label>
            <div>Supplier email: {sup?.email ? <b>{sup.email}</b> : <span className="text-danger">not set (add it on the Catalogue tab → Suppliers)</span>}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a className={btn} href={`/api/admin/stock/file?kind=po-pdf&id=${o.id}`} target="_blank" data-testid="po-pdf">PDF</a>
            <a className={btn} href={`/api/admin/stock/file?kind=po-csv&id=${o.id}`} data-testid="po-csv">CSV</a>
            <a className={btnSun} href={mailtoFor(o, sup)} data-testid="po-email">✉ Email supplier</a>
            {o.status === "draft" && <button className={btn} onClick={() => act("order", { status: "sent" }, "Marked as sent.")} data-testid="po-mark-sent">Mark as sent</button>}
            {o.status === "sent" && <button className={btn} onClick={() => act("order", { status: "draft" }, "Back to draft.")}>Back to draft</button>}
            {["draft", "sent"].includes(o.status) && <button className={btn} onClick={() => confirm("Cancel this order?") && act("order", { status: "cancelled" }, "Cancelled.")}>Cancel order</button>}
          </div>
          <p className="text-xs text-muted">"Email supplier" opens a draft in your mail app with the lines filled in. Download the PDF and attach it; the app never sends email itself.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white border-2 border-ink">
              <thead className="bg-paper text-left"><tr><th className="p-1">Item</th><th className="p-1 text-right">Qty</th><th className="p-1 text-right">Price</th><th className="p-1 text-right">Total</th><th className="p-1 text-right">Received</th><th></th></tr></thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.id} className="border-t border-ink/10">
                    <td className="p-1">{l.description}<span className="block text-xs text-muted">{l.sku} · {l.unit}</span></td>
                    <td className="p-1 text-right">
                      {o.status === "draft" ? <input className="w-16 border border-ink p-0.5 text-right" defaultValue={l.qty} onBlur={(e) => Number(e.target.value) !== l.qty && act("order", { lines: [{ id: l.id, qty: Number(e.target.value), price: l.price }] }, "Line saved.")} /> : l.qty}
                    </td>
                    <td className="p-1 text-right">
                      {o.status === "draft" ? <input className="w-20 border border-ink p-0.5 text-right" defaultValue={l.price ?? ""} onBlur={(e) => act("order", { lines: [{ id: l.id, qty: l.qty, price: e.target.value === "" ? null : Number(e.target.value) }] }, "Line saved.")} /> : money(l.price)}
                    </td>
                    <td className="p-1 text-right">{l.price == null ? "–" : money(l.price * l.qty)}</td>
                    <td className="p-1 text-right">
                      {l.receivedQty}
                      {["sent", "part_received"].includes(o.status) && l.receivedQty < l.qty && (
                        <input className="ml-1 w-14 border border-ink p-0.5 text-right" placeholder={`+${l.qty - l.receivedQty}`} value={recv[l.id] ?? ""} onChange={(e) => setRecv({ ...recv, [l.id]: Number(e.target.value) })} data-testid="recv-input" />
                      )}
                    </td>
                    <td className="p-1">{o.status === "draft" && <button className="text-danger text-xs underline" onClick={() => act("order", { lines: [{ id: l.id, qty: 0, remove: true }] }, "Line removed.")}>remove</button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t-2 border-ink"><td className="p-1 font-bold" colSpan={3}>Total ex GST</td><td className="p-1 text-right font-bold">{money(o.total)}</td><td colSpan={2}></td></tr></tfoot>
            </table>
          </div>
          {o.status === "draft" && <CatalogueSearch placeholder="Add a line: search catalogue" onPick={(i) => act("order", { lines: [{ itemId: i.id, qty: 1 }] }, "Line added.")} />}
          {["sent", "part_received"].includes(o.status) && (
            <div className="flex gap-2">
              <button className={btnSun} data-testid="recv-save" onClick={() => act("receive", { lines: Object.entries(recv).filter(([, q]) => q > 0).map(([lineId, qty]) => ({ lineId: Number(lineId), qty })) }, "Received into the Workshop.").then(() => setRecv({}))}>Receive entered qty</button>
              <button className={btn} onClick={() => act("receive", { lines: o.lines.map((l) => ({ lineId: l.id, qty: l.qty - l.receivedQty })) }, "All received into the Workshop.")} data-testid="recv-all">Receive everything</button>
            </div>
          )}
        </div>
      )}
    </OfficeShell>
  );
}
