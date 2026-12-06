"use client";

import { useEffect, useState } from "react";
import { btn, btnSun, card, CatalogueSearch, Err, money, office, OfficeShell, Ok, useOffice, type Loc } from "@/components/stock/Office";

type Par = { itemId: string; sku: string; description: string; unit: string; category: string; min: number; target: number; bin: string; suggested: boolean; qty: number | null; supplier?: string; price?: number | null };
type Plan = { row: number; location: string; description: string; min: number; target: number; bin: string; action: string };
type Preview = { saved: number; removed: number; created: number; issues: string[]; plan: Plan[]; locations: { name: string; dropped: number }[] };

/** Par levels per location: min/target/bin, suggested kit, CSV export/import (with preview), bin label PDF. */
export default function ParsPage() {
  const ov = useOffice<{ locations: Loc[] }>("overview");
  const [loc, setLoc] = useState("");
  useEffect(() => {
    if (!loc && ov.data) setLoc(ov.data.locations.find((l) => l.kind === "van" && !l.archived)?.id || "workshop");
  }, [ov.data, loc]);
  const { data, error, reload } = useOffice<{ pars: Par[]; location: Loc }>("pars", loc ? `location=${loc}` : "location=workshop");
  const [edit, setEdit] = useState<Record<string, { min: number; target: number; bin: string; remove?: boolean }>>({});
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [csv, setCsv] = useState("");
  const [replace, setReplace] = useState(true);
  const [markSuggested, setMarkSuggested] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const val = (p: Par) => edit[p.itemId] || { min: p.min, target: p.target, bin: p.bin };
  const change = (p: Par, k: "min" | "target" | "bin", v: string) => setEdit({ ...edit, [p.itemId]: { ...val(p), [k]: k === "bin" ? v.toUpperCase() : Number(v) } });
  const save = async () => {
    const r = await office("pars", { locationId: loc, pars: Object.entries(edit).map(([itemId, v]) => ({ itemId, ...v })) });
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    if (r.ok) {
      setEdit({});
      setMsg("Pars saved.");
      reload();
    }
  };
  const add = async (itemId: string) => {
    const r = await office("pars", { locationId: loc, pars: [{ itemId, min: 1, target: 2, bin: "" }] });
    setErr(r.ok ? "" : r.data.error || "Could not add.");
    reload();
  };
  const runCsv = async (dryRun: boolean) => {
    const r = await office("pars-csv", { csv, replace, dryRun, suggested: markSuggested });
    if (!r.ok) return setErr(Object.values(r.data.issues || {})[0] || r.data.error || "Import failed.");
    setErr("");
    if (dryRun) setPreview(r.data as unknown as Preview);
    else {
      const p = r.data as unknown as Preview;
      setPreview(null);
      setCsv("");
      setMsg(`Imported: ${p.saved} pars saved, ${p.created} new items, ${p.removed} removed.${p.issues.length ? ` ${p.issues.length} row(s) skipped/adjusted.` : ""}`);
      reload();
    }
  };
  const dirty = Object.keys(edit).length;
  const suggested = data?.pars.filter((p) => p.suggested).length || 0;
  return (
    <OfficeShell title="Par levels" wide>
      <Err msg={ov.error || error || err} />
      <Ok msg={msg} />
      <div className="flex flex-wrap gap-2 items-center mb-3">
        <select value={loc} onChange={(e) => { setLoc(e.target.value); setEdit({}); }} className="border-2 border-ink p-2 bg-white font-bold" data-testid="pars-location">
          {ov.data?.locations.filter((l) => !l.archived).map((l) => <option key={l.id} value={l.id}>{l.name}{l.staffName ? ` (${l.staffName})` : ""}</option>)}
        </select>
        <a className={btn} href="/api/admin/stock/file?kind=pars-csv" data-testid="pars-export">Export all pars (CSV)</a>
        <a className={btn} href={`/api/admin/stock/file?kind=labels&location=${loc}`} target="_blank" data-testid="pars-labels">Bin labels (A4 PDF)</a>
        <button className={btn} onClick={async () => { const r = await office("apply-kit", { locationId: loc }); setMsg(r.ok ? `Suggested kit: ${(r.data as { added: number }).added} items added.` : ""); reload(); }}>Add suggested kit</button>
      </div>
      {suggested > 0 && <p className="mb-2 border-2 border-ink bg-sun/40 p-2 text-sm font-bold" data-testid="suggested-note">{suggested} lines are the suggested starter kit — suggested, edit me. Saving a line (or importing your CSV) makes it yours.</p>}
      <div className="mb-2"><CatalogueSearch placeholder="Add an item to this location: search catalogue or custom items" onPick={(i) => add(i.id)} /></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white border-2 border-ink" data-testid="pars-table">
          <thead className="bg-paper text-left"><tr><th className="p-1">Bin</th><th className="p-1">Item</th><th className="p-1 text-right">Min</th><th className="p-1 text-right">Target</th><th className="p-1 text-right">Have</th><th className="p-1">Supplier · price</th><th></th></tr></thead>
          <tbody>
            {data?.pars.map((p) => {
              const v = val(p);
              return (
                <tr key={p.itemId} className={`border-t border-ink/10 ${v.remove ? "opacity-40 line-through" : ""} ${edit[p.itemId] ? "bg-sun/10" : ""}`}>
                  <td className="p-1"><input value={v.bin} onChange={(e) => change(p, "bin", e.target.value)} className="w-16 border border-ink p-0.5 uppercase" placeholder="L1-A1" /></td>
                  <td className="p-1">{p.description}{p.suggested && <span className="ml-1 text-[10px] bg-sun px-1">suggested — edit me</span>}<span className="block text-xs text-muted">{p.unit}{p.sku ? ` · ${p.sku}` : ""}</span></td>
                  <td className="p-1 text-right"><input value={v.min} onChange={(e) => change(p, "min", e.target.value)} className="w-14 border border-ink p-0.5 text-right" inputMode="decimal" /></td>
                  <td className="p-1 text-right"><input value={v.target} onChange={(e) => change(p, "target", e.target.value)} className="w-14 border border-ink p-0.5 text-right" inputMode="decimal" /></td>
                  <td className={`p-1 text-right ${p.qty != null && p.qty < p.min ? "text-danger font-bold" : ""}`}>{p.qty ?? "–"}</td>
                  <td className="p-1 text-xs">{p.supplier || <span className="text-muted">no supplier</span>} · {money(p.price)}</td>
                  <td className="p-1"><button className="text-xs underline text-danger" onClick={() => setEdit({ ...edit, [p.itemId]: { ...v, remove: !v.remove } })}>{v.remove ? "keep" : "remove"}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {dirty > 0 && (
        <div className="sticky bottom-0 bg-white border-2 border-ink p-2 flex gap-2 items-center mt-2">
          <b className="flex-1">{dirty} change(s)</b>
          <button className={btn} onClick={() => setEdit({})}>Undo</button>
          <button className={btnSun} onClick={save} data-testid="pars-save">Save pars</button>
        </div>
      )}
      <section className={`${card} mt-6`} data-testid="pars-import">
        <h2 className="font-bold">Import pars from CSV</h2>
        <p className="text-xs text-muted">
          Columns: <code>location, item/sku, description, unit, min, target, bin</code> (Excel CSV is fine; comma, semicolon or tab). Location = the van name (e.g. Hiace) or Workshop.
          Items match by item_id, then SKU, then exact description; anything else becomes a new custom item. Edit the export and import it back, or paste your own list.
        </p>
        <input type="file" accept=".csv,text/csv,text/plain" className="mt-2 text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setCsv(await f.text()); setPreview(null); } }} data-testid="pars-file" />
        <textarea value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} rows={4} className="mt-2 w-full border-2 border-ink p-2 font-mono text-xs" placeholder={"location,sku,description,unit,min,target,bin\nHiace,,Cable ties UV 300mm,bag,1,3,L1-A2"} />
        <label className="flex items-center gap-2 text-sm mt-1"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace the whole list for each van in the file (removes lines not in the file, e.g. the suggested kit)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={markSuggested} onChange={(e) => setMarkSuggested(e.target.checked)} /> Mark imported lines "suggested — edit me" (until someone checks them)</label>
        <div className="flex gap-2 mt-2">
          <button className={btn} disabled={!csv.trim()} onClick={() => runCsv(true)} data-testid="pars-preview">Preview</button>
          {preview && <button className={btnSun} onClick={() => runCsv(false)} data-testid="pars-apply">Import {preview.plan.length} rows</button>}
        </div>
        {preview && (
          <div className="mt-2 text-sm" data-testid="pars-preview-result">
            <p><b>{preview.plan.length}</b> rows OK · <b>{preview.created}</b> new items · {preview.locations.map((l) => `${l.name}${replace ? ` (${l.dropped} lines removed)` : ""}`).join(", ")}</p>
            {preview.issues.length > 0 && <ul className="mt-1 text-danger text-xs list-disc pl-4">{preview.issues.slice(0, 30).map((i) => <li key={i}>{i}</li>)}</ul>}
            <table className="mt-2 w-full text-xs bg-white border border-ink">
              <tbody>
                {preview.plan.slice(0, 40).map((p) => (
                  <tr key={p.row} className="border-t border-ink/10"><td className="p-0.5">{p.row}</td><td className="p-0.5">{p.location}</td><td className="p-0.5">{p.description}</td><td className="p-0.5">{p.min}/{p.target}</td><td className="p-0.5">{p.bin}</td><td className="p-0.5 font-bold">{p.action}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </OfficeShell>
  );
}
