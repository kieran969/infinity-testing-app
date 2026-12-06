"use client";

import { useEffect, useMemo, useState } from "react";
import { RemindButtons } from "@/components/stock/Remind";
import { Stepper, VanShell } from "@/components/stock/VanShell";
import { postJson } from "@/lib/client/fetch";
import { lastJob, sendStock, type MyVan, type VanPar } from "@/lib/client/stock";

type Restock = { need: number; unit: string; workshopLow: boolean } | null;

/**
 * "Used stock": mark things off as you go (a tub of glue, a box of glands). Tap the item, tap −1: done.
 * Your usual items are at the top. Works offline. Anything at/below min goes on tomorrow's restock pick list.
 */
export default function UsedPage() {
  return <VanShell title="USED STOCK">{(d, reload) => <Used d={d} reload={reload} />}</VanShell>;
}

function restockLocal(p: VanPar, qty: number): Restock {
  if (p.min <= 0 || qty > p.min) return null;
  return { need: Math.max(0, p.target - qty), unit: p.unit, workshopLow: false };
}

function Used({ d, reload }: { d: MyVan & { van: NonNullable<MyVan["van"]> }; reload: () => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<VanPar | null>(null);
  const [qty, setQty] = useState(1);
  const [job, setJob] = useState("");
  const [linkJob, setLinkJob] = useState(false);
  const [delta, setDelta] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<{ text: string; restock: string } | null>(null);
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("job") || "";
    const j = fromUrl || lastJob();
    setJob(j);
    setLinkJob(Boolean(fromUrl));
  }, []);
  useEffect(() => {
    setDelta({});
  }, [d.pars]);
  const have = (p: VanPar) => (p.qty == null && delta[p.itemId] == null ? null : (p.qty ?? 0) + (delta[p.itemId] || 0));
  const byId = useMemo(() => new Map(d.pars.map((p) => [p.itemId, p])), [d.pars]);
  const frequent = d.frequent.map((id) => byId.get(id)).filter(Boolean) as VanPar[];
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return d.pars.filter((p) => words.every((w) => `${p.description} ${p.sku} ${p.bin} ${p.category}`.toLowerCase().includes(w)));
  }, [d.pars, q]);
  const tomorrow = new Map(d.tomorrow.map((t) => [t.itemId, t]));

  const use = async (p: VanPar, n: number, kind: "used" | "found" = "used") => {
    setOpen(null);
    setQty(1);
    const after = (have(p) ?? 0) + (kind === "used" ? -n : n);
    setDelta({ ...delta, [p.itemId]: (delta[p.itemId] || 0) + (kind === "used" ? -n : n) });
    const r = await sendStock(`${kind === "used" ? "Used" : "Put back"} ${p.description}`, { op: "adjust", locationId: d.van.id, itemId: p.itemId, qty: n, kind, jobNumber: linkJob ? job : "" });
    if (!r.ok && !r.queued) {
      setDelta((x) => ({ ...x, [p.itemId]: (x[p.itemId] || 0) - (kind === "used" ? -n : n) }));
      return setToast({ text: r.data?.error || "Could not save.", restock: "" });
    }
    const rs: Restock = r.queued ? restockLocal(p, after) : ((r.data?.restock as Restock) ?? null);
    setToast({
      text: `${kind === "used" ? "−" : "+"}${n} ${p.unit === "each" ? "" : p.unit + " "}${p.description}${linkJob && job ? ` · job #${job}` : ""}${r.queued ? " (saved on the phone, sends when online)" : ""}`,
      restock: rs && rs.need > 0 ? `On tomorrow's restock: you'll get ${rs.need} ${rs.unit === "each" ? "" : rs.unit}${rs.workshopLow ? " (workshop is low too: it's on the order list)" : ""}.` : "",
    });
    if (!r.queued) reload();
  };

  const Tile = ({ p }: { p: VanPar }) => {
    const h = have(p);
    const low = h != null && p.min > 0 && h <= p.min;
    return (
      <button type="button" onClick={() => { setOpen(p); setQty(1); }} className={`text-left border-2 bg-white p-2 min-h-16 ${low ? "border-danger" : "border-ink"}`} data-testid="used-item">
        <span className="block font-bold text-sm leading-tight">{p.description}</span>
        <span className={`block text-xs mt-0.5 ${low ? "text-danger font-bold" : "text-muted"}`}>
          {h == null ? "not counted" : `have ${h}`} {p.unit !== "each" ? p.unit : ""}{p.bin ? ` · ${p.bin}` : ""}{tomorrow.has(p.itemId) ? " · restock tomorrow" : ""}
        </span>
      </button>
    );
  };

  const decide = async (id: string, action: "confirm" | "dismiss") => {
    await postJson("/api/stock", { op: "pending", id, action });
    reload();
  };

  return (
    <div className="space-y-4 pb-24" data-testid="used-screen">
      <div className="sticky top-14 z-20 bg-paper -mx-4 px-4 pt-1 pb-2 space-y-2">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${d.van.name}: glue, gland, mc4…`} className="w-full border-2 border-ink p-3 text-base" data-testid="item-search" />
        {job && (
          <button type="button" onClick={() => setLinkJob(!linkJob)} className={`text-sm font-bold px-3 py-1 border-2 border-ink ${linkJob ? "bg-ink text-sun" : "bg-white"}`} data-testid="used-job-chip">
            {linkJob ? "✓ " : ""}Job #{job}
          </button>
        )}
      </div>
      {toast && (
        <div className="border-2 border-ok bg-green-50 p-3" data-testid="used-toast" role="status">
          <p className="font-bold">✓ {toast.text}</p>
          {toast.restock && <p className="text-sm mt-1" data-testid="used-tomorrow">📦 {toast.restock}</p>}
        </div>
      )}
      {!q && frequent.length > 0 && (
        <section>
          <h2 className="font-bold text-sm text-muted mb-1">YOUR USUAL</h2>
          <div className="grid grid-cols-2 gap-2">{frequent.map((p) => <Tile key={p.itemId} p={p} />)}</div>
        </section>
      )}
      {!q && d.tomorrow.length > 0 && (
        <p className="text-sm border-2 border-ink bg-sun/30 p-2" data-testid="tomorrow-list">
          📦 Tomorrow's restock for {d.van.name}: {d.tomorrow.map((t) => `${t.need} × ${t.description}`).join(", ")}
        </p>
      )}
      <section>
        <h2 className="font-bold text-sm text-muted mb-1">{q ? `${list.length} MATCH${list.length === 1 ? "" : "ES"}` : "EVERYTHING ON THE VAN"}</h2>
        <div className="grid grid-cols-2 gap-2">{list.map((p) => <Tile key={p.itemId} p={p} />)}</div>
        {!list.length && <p className="text-sm">Not on the van list. Use "Wasn't on the van" to tell the office.</p>}
      </section>
      <section id="suggested">
        <h2 className="font-bold">From your ServiceM8 jobs</h2>
        {!d.pending.length && <p className="text-sm">Nothing to confirm.</p>}
        <ul className="mt-2 space-y-2">
          {d.pending.map((p) => (
            <li key={p.id} className="border-2 border-ink bg-white p-2 text-sm" data-testid="pending-row">
              <div className="font-bold">{p.description || p.name}</div>
              <div className="text-xs text-muted">Job #{p.jobNumber || "?"} · {p.qty}</div>
              <div className="flex gap-2 mt-2">
                <button className="flex-1 tap bg-sun border-2 border-ink font-bold" onClick={() => decide(p.id, "confirm")}>Confirm −{p.qty}</button>
                <button className="flex-1 tap bg-white border-2 border-ink font-bold" onClick={() => decide(p.id, "dismiss")}>Not from van</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/40 flex items-end" onClick={() => setOpen(null)}>
          <div className="w-full bg-white border-t-4 border-sun p-4 safe-bottom space-y-3 max-w-lg mx-auto" onClick={(e) => e.stopPropagation()} data-testid="used-sheet">
            <div>
              <div className="font-bold text-lg leading-tight">{open.description}</div>
              <div className="text-sm text-muted">{have(open) == null ? "not counted yet" : `have ${have(open)}`} {open.unit} · min {open.min}{open.bin ? ` · ${open.bin}` : ""}</div>
            </div>
            <button type="button" onClick={() => use(open, 1)} className="w-full h-16 bg-sun border-2 border-ink font-bold text-2xl" data-testid="used-minus-one">−1 used</button>
            <div className="flex items-center gap-2">
              <Stepper value={qty} onChange={setQty} step={1} />
              <button type="button" onClick={() => qty > 0 && use(open, qty)} className="flex-1 h-12 bg-ink text-sun font-bold" data-testid="used-qty">Used {qty}</button>
            </div>
            <RemindButtons locationId={d.van.id} itemId={open.itemId} description={open.description} onDone={(m) => { setOpen(null); setToast({ text: `🔔 ${open.description}: ${m}`, restock: "" }); }} />
            <div className="flex justify-between text-sm">
              <button type="button" className="underline" onClick={() => use(open, qty || 1, "found")}>Put back / found {qty || 1}</button>
              <button type="button" className="underline" onClick={() => setOpen(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
