"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api, postJson } from "@/lib/client/fetch";

const TABS = [
  ["/admin/stock", "Restock"],
  ["/admin/stock/orders", "Orders"],
  ["/admin/stock/pars", "Pars"],
  ["/admin/stock/items", "Catalogue"],
  ["/admin/stock/vans", "Vans"],
  ["/admin/stock/usage", "SM8 usage"],
  ["/admin/stock/tools", "Tools"],
  ["/admin/stock/checks", "Van checks"],
  ["/admin/stock/reports", "Reports"],
] as const;

export function OfficeShell({ title, children, wide = false }: { title: string; children: React.ReactNode; wide?: boolean }) {
  const path = usePathname();
  return (
    <>
      <Header title="OFFICE · STOCK" back="/admin" />
      <nav className="bg-white border-b-2 border-ink overflow-x-auto" data-testid="stock-nav">
        <div className="flex gap-1 px-2 py-2 w-max">
          {TABS.map(([href, label]) => {
            const on = href === "/admin/stock" ? path === href : path?.startsWith(href);
            return (
              <Link key={href} href={href} className={`px-3 py-1.5 text-sm font-bold border-2 border-ink whitespace-nowrap ${on ? "bg-ink text-sun" : "bg-white"}`}>
                {label}
              </Link>
            );
          })}
          <Link href="/stock" className="px-3 py-1.5 text-sm font-bold border-2 border-ink bg-sun whitespace-nowrap">Tech view</Link>
        </div>
      </nav>
      <main className={`px-3 py-4 mx-auto pb-24 ${wide ? "max-w-5xl" : "max-w-3xl"}`}>
        <h1 className="text-2xl font-bold mb-3">{title}</h1>
        {children}
      </main>
    </>
  );
}

/** Load an office stock view: useOffice<T>("overview"). 403 → "needs an admin PIN". */
export function useOffice<T>(op: string, params = "") {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const r = await api<T>(`/api/admin/stock?op=${op}${params ? `&${params}` : ""}`);
    if (r.ok) {
      setData(r.data);
      setError("");
    } else if (r.status === 403) setError("Office stock needs an admin PIN.");
    else if (r.status !== 401) setError(r.data.error || "Could not load.");
  }, [op, params]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, reload: load };
}

export async function office(op: string, body: Record<string, unknown> = {}) {
  return postJson("/api/admin/stock", { op, ...body });
}

export const money = (n: number | null | undefined) => (n == null ? "–" : `$${n.toFixed(2)}`);
export const Err = ({ msg }: { msg: string }) => (msg ? <p className="my-2 border-2 border-danger bg-red-50 text-danger font-bold p-2 text-sm" data-testid="office-error">{msg}</p> : null);
export const Ok = ({ msg }: { msg: string }) => (msg ? <p className="my-2 border-2 border-ok bg-green-50 font-bold p-2 text-sm" data-testid="office-ok">{msg}</p> : null);
export const card = "border-2 border-ink bg-white p-3";
export const btn = "px-3 py-2 border-2 border-ink font-bold text-sm bg-white disabled:opacity-50";
export const btnSun = "px-3 py-2 border-2 border-ink font-bold text-sm bg-sun disabled:opacity-50";

export type Loc = { id: string; name: string; kind: string; staffId: string | null; archived: boolean; address: string; staffName?: string };
export type CatItem = { id: string; sku: string; description: string; unit: string; category: string; brand: string; supplier: string; price: number | null; priceSource: string; source: string; active: boolean };

/** Catalogue search (office: shows supplier + price). */
export function CatalogueSearch({ onPick, placeholder = "Search catalogue: sku, description, brand" }: { onPick: (i: CatItem) => void; placeholder?: string }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<CatItem[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setItems([]);
      return;
    }
    const t = setTimeout(() => {
      api<{ items: CatItem[] }>(`/api/admin/stock?op=items&limit=12&q=${encodeURIComponent(q)}`).then((r) => {
        if (r.ok) setItems(r.data.items);
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="w-full border-2 border-ink p-2" data-testid="cat-search" />
      {items.length > 0 && (
        <ul className="absolute z-20 inset-x-0 border-2 border-t-0 border-ink bg-white max-h-80 overflow-auto shadow-card">
          {items.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                className="w-full text-left p-2 text-sm hover:bg-sun/30"
                onClick={() => {
                  onPick(i);
                  setQ("");
                  setItems([]);
                }}
              >
                <b>{i.description}</b>
                <span className="block text-xs text-muted">
                  {[i.supplier, i.sku, i.unit, i.price != null ? money(i.price) : "", i.source !== "catalogue" ? i.source : ""].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
