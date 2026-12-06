"use client";

import { useState } from "react";
import { btn, btnSun, card, Err, money, office, OfficeShell, Ok, useOffice, type CatItem } from "@/components/stock/Office";

type Supplier = { name: string; email: string; account: string; phone: string; notes: string; items: number; orders: number };

/** Catalogue (supplier price lists, uploaded by script) + custom items + supplier order emails. Office only. */
export default function ItemsPage() {
  const [q, setQ] = useState("");
  const [source, setSource] = useState("");
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useOffice<{ items: CatItem[]; total: number }>("items", `q=${encodeURIComponent(q)}&source=${source}&limit=50&offset=${offset}`);
  const sup = useOffice<{ suppliers: Supplier[] }>("orders", "status=none");
  const [editing, setEditing] = useState<Partial<CatItem> | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const save = async () => {
    const r = await office("item", editing!);
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    if (r.ok) {
      setEditing(null);
      setMsg("Item saved.");
      reload();
    }
  };
  const suppliers = sup.data?.suppliers || [];
  return (
    <OfficeShell title="Catalogue" wide>
      <Err msg={error || err} />
      <Ok msg={msg} />
      <div className="flex flex-wrap gap-2 mb-2">
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder="Search sku, description, brand, category" className="flex-1 min-w-48 border-2 border-ink p-2" data-testid="items-search" />
        <select value={source} onChange={(e) => { setSource(e.target.value); setOffset(0); }} className="border-2 border-ink p-2 bg-white">
          <option value="">All</option><option value="catalogue">Supplier catalogue</option><option value="custom">Custom</option><option value="kit">Suggested kit</option>
        </select>
        <button className={btnSun} onClick={() => setEditing({ description: "", unit: "each", supplier: "", price: null })} data-testid="item-add">+ Custom item</button>
      </div>
      <p className="text-xs text-muted mb-2">{data?.total ?? "…"} items. Supplier prices come from the uploaded price lists (scripts/upload-stock-catalogue.mjs) and are ex GST. Techs never see prices.</p>
      {editing && (
        <div className={`${card} mb-3 grid grid-cols-2 gap-2 text-sm`} data-testid="item-form">
          <label className="col-span-2">Description<input className="w-full border-2 border-ink p-1" value={editing.description || ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></label>
          <label>SKU<input className="w-full border-2 border-ink p-1" value={editing.sku || ""} onChange={(e) => setEditing({ ...editing, sku: e.target.value })} /></label>
          <label>Unit<input className="w-full border-2 border-ink p-1" value={editing.unit || ""} onChange={(e) => setEditing({ ...editing, unit: e.target.value })} placeholder="each, m, box, roll" /></label>
          <label>Preferred supplier<input list="sup-list" className="w-full border-2 border-ink p-1" value={editing.supplier || ""} onChange={(e) => setEditing({ ...editing, supplier: e.target.value })} /></label>
          <label>Price ex GST<input className="w-full border-2 border-ink p-1" inputMode="decimal" value={editing.price ?? ""} onChange={(e) => setEditing({ ...editing, price: e.target.value === "" ? null : (e.target.value as unknown as number) })} /></label>
          <label className="col-span-2">Category<input className="w-full border-2 border-ink p-1" value={editing.category || ""} onChange={(e) => setEditing({ ...editing, category: e.target.value })} /></label>
          <div className="col-span-2 flex gap-2"><button className={btnSun} onClick={save} data-testid="item-save">Save</button><button className={btn} onClick={() => setEditing(null)}>Cancel</button></div>
        </div>
      )}
      <datalist id="sup-list">{suppliers.map((s) => <option key={s.name} value={s.name} />)}</datalist>
      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white border-2 border-ink" data-testid="items-table">
          <thead className="bg-paper text-left"><tr><th className="p-1">Item</th><th className="p-1">Unit</th><th className="p-1">Supplier</th><th className="p-1 text-right">Price</th><th></th></tr></thead>
          <tbody>
            {data?.items.map((i) => (
              <tr key={i.id} className="border-t border-ink/10">
                <td className="p-1">{i.description}<span className="block text-xs text-muted">{[i.sku, i.brand, i.category, i.source !== "catalogue" ? i.source : ""].filter(Boolean).join(" · ")}</span></td>
                <td className="p-1">{i.unit}</td>
                <td className="p-1">{i.supplier || "–"}</td>
                <td className="p-1 text-right">{money(i.price)}<span className="block text-[10px] text-muted">{i.priceSource}</span></td>
                <td className="p-1"><button className="underline text-xs" onClick={() => setEditing(i)}>edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2 mt-2">
        <button className={btn} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>← Prev</button>
        <button className={btn} disabled={!data || offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>Next →</button>
      </div>
      <section className="mt-6" data-testid="suppliers">
        <h2 className="font-bold text-lg">Suppliers</h2>
        <p className="text-xs text-muted">The order email is used by "Email supplier" on a PO (opens a draft in your mail app).</p>
        <div className="space-y-2 mt-2">
          {suppliers.map((s) => <SupplierRow key={s.name} s={s} onSaved={() => { setMsg(`${s.name} saved.`); sup.reload(); }} onError={setErr} />)}
        </div>
      </section>
    </OfficeShell>
  );
}

function SupplierRow({ s, onSaved, onError }: { s: Supplier; onSaved: () => void; onError: (m: string) => void }) {
  const [v, setV] = useState(s);
  const dirty = v.email !== s.email || v.account !== s.account;
  return (
    <div className={`${card} flex flex-wrap gap-2 items-center text-sm`}>
      <b className="w-40">{s.name}<span className="block text-xs text-muted font-normal">{s.items} items · {s.orders} orders</span></b>
      <input value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} placeholder="orders email" className="flex-1 min-w-40 border-2 border-ink p-1" />
      <input value={v.account} onChange={(e) => setV({ ...v, account: e.target.value })} placeholder="account no." className="w-32 border-2 border-ink p-1" />
      {dirty && <button className={btnSun} onClick={async () => { const r = await office("supplier", v); if (r.ok) onSaved(); else onError(Object.values(r.data.issues || {})[0] || "Could not save."); }}>Save</button>}
    </div>
  );
}
