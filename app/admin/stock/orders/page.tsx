"use client";

import Link from "next/link";
import { useState } from "react";
import { card, money, OfficeShell, useOffice, Err } from "@/components/stock/Office";

type O = { id: string; po: string; supplier: string; status: string; createdAt: string; sentAt: string | null; total: number; lines: { qty: number; receivedQty: number }[] };
const STATUS: Record<string, string> = { draft: "Draft", sent: "Sent", part_received: "Part received", received: "Received", cancelled: "Cancelled" };
const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Perth", day: "2-digit", month: "short", year: "2-digit" }).format(new Date(iso)) : "");

/** Purchase orders, filterable by supplier (= order history per supplier) and status. */
export default function OrdersPage() {
  const [supplier, setSupplier] = useState("");
  const [status, setStatus] = useState("");
  const { data, error } = useOffice<{ orders: O[]; suppliers: { name: string; orders: number }[] }>("orders", `supplier=${encodeURIComponent(supplier)}&status=${status}`);
  const total = (data?.orders || []).filter((o) => o.status !== "cancelled").reduce((s, o) => s + o.total, 0);
  return (
    <OfficeShell title="Purchase orders">
      <Err msg={error} />
      <div className="flex flex-wrap gap-2 mb-3">
        <select value={supplier} onChange={(e) => setSupplier(e.target.value)} className="border-2 border-ink p-2 bg-white" data-testid="orders-supplier">
          <option value="">All suppliers</option>
          {data?.suppliers.filter((s) => s.orders).map((s) => <option key={s.name} value={s.name}>{s.name} ({s.orders})</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="border-2 border-ink p-2 bg-white">
          <option value="">Any status</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {supplier && <p className="text-sm mb-2">Order history for <b>{supplier}</b>: {data?.orders.length || 0} orders, {money(total)} ex GST.</p>}
      {data && !data.orders.length && <p className={card}>No orders yet. Create them from Restock.</p>}
      <ul className="space-y-2">
        {data?.orders.map((o) => (
          <li key={o.id}>
            <Link href={`/admin/stock/orders/${o.id}`} className={`${card} flex justify-between gap-2`} data-testid="order-row">
              <span>
                <b>{o.po}</b> · {o.supplier}
                <span className="block text-xs text-muted">{day(o.createdAt)} · {o.lines.length} lines{o.sentAt ? ` · sent ${day(o.sentAt)}` : ""}</span>
              </span>
              <span className="text-right">
                <span className={`block text-xs font-bold px-1 ${o.status === "received" ? "bg-ok text-white" : o.status === "draft" ? "bg-paper" : o.status === "cancelled" ? "bg-black/20" : "bg-sun"}`}>{STATUS[o.status]}</span>
                <b>{money(o.total)}</b>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </OfficeShell>
  );
}
