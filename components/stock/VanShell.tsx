"use client";

import Link from "next/link";
import { Header } from "@/components/Header";
import { useMyVan, useVanChoice, type MyVan } from "@/lib/client/stock";

/** Shared frame for the tech stock screens: loads (or uses the cached) van, offline + queue banners, office van picker. */
export function VanShell({ title, back = "/stock", children }: { title: string; back?: string; children: (d: MyVan & { van: NonNullable<MyVan["van"]> }, reload: () => void) => React.ReactNode }) {
  const [choice, setChoice] = useVanChoice();
  const { data, error, offline, queued, reload } = useMyVan<MyVan>(choice || undefined);
  return (
    <>
      <Header title={title} back={back} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-28">
        {offline && <p className="mb-3 border-2 border-amber-500 bg-amber-50 p-2 text-sm font-bold" data-testid="stock-offline">No signal: showing your van as last loaded. Anything you save waits on the phone and sends when you're back online.</p>}
        {queued > 0 && <p className="mb-3 border-2 border-ink bg-sun/30 p-2 text-sm" data-testid="stock-queued">{queued} stock update(s) waiting to send.</p>}
        {error && <p className="border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {data?.admin && data.van && data.vans.length > 0 && (
          <label className="block mb-3 text-sm font-bold">
            {data.ownVan?.id === data.van.id ? "Your vehicle (office can view others)" : "Viewing (office)"}
            <select className="mt-1 w-full border-2 border-ink p-2 bg-white" value={data.van.id} onChange={(e) => setChoice(e.target.value)} data-testid="van-picker">
              {data.vans.map((v) => (
                <option key={v.id} value={v.id}>{v.name}{v.staffName ? ` · ${v.staffName}` : ""}</option>
              ))}
            </select>
          </label>
        )}
        {data && !data.van && (
          <div data-testid="no-vehicle">
            <div className="border-2 border-ink bg-white p-4">
              <p className="font-bold">No vehicle assigned</p>
              <p className="text-sm mt-1">{data.admin ? "You don't drive one of the vans, so there's nothing to count or mark off here. You can still look at any van or the workshop:" : "Van counts and used stock are for the van drivers. If you've been given a van, ask the office to assign it to you."}</p>
            </div>
            {data.admin && (
              <ul className="mt-3 space-y-2" data-testid="view-locations">
                {data.vans.map((v) => (
                  <li key={v.id}>
                    <button type="button" onClick={() => setChoice(v.id)} className="w-full text-left border-2 border-ink bg-white p-3">
                      <b>{v.kind === "workshop" ? "🏭 " : "🚐 "}{v.name}</b>
                      {v.staffName && <span className="text-sm text-muted"> · {v.staffName}</span>}
                    </button>
                  </li>
                ))}
                <li><Link href="/admin/stock/vans" className="block text-center underline font-bold mt-1">Assign vehicles to drivers (Office → Stock → Vans)</Link></li>
              </ul>
            )}
          </div>
        )}
        {!data && !error && <p>Loading…</p>}
        {data?.van && children(data as MyVan & { van: NonNullable<MyVan["van"]> }, reload)}
      </main>
    </>
  );
}

export function Stepper({ value, onChange, step = 1, testId }: { value: number | null; onChange: (v: number) => void; step?: number; testId?: string }) {
  const v = value ?? 0;
  return (
    <div className="flex items-stretch shrink-0" data-testid={testId}>
      <button type="button" className="w-12 h-12 border-2 border-ink bg-white text-2xl font-bold" aria-label="Less" onClick={() => onChange(Math.max(0, Math.round((v - step) * 100) / 100))}>−</button>
      <input
        inputMode="decimal"
        className={`w-16 h-12 border-y-2 border-ink text-center text-xl font-bold ${value == null ? "text-black/30" : ""}`}
        value={value == null ? "" : String(value)}
        placeholder="–"
        onChange={(e) => {
          const n = Number(e.target.value.replace(",", "."));
          if (e.target.value === "") onChange(0);
          else if (Number.isFinite(n) && n >= 0) onChange(n);
        }}
        aria-label="Quantity"
      />
      <button type="button" className="w-12 h-12 border-2 border-ink bg-sun text-2xl font-bold" aria-label="More" onClick={() => onChange(Math.round((v + step) * 100) / 100)}>+</button>
    </div>
  );
}
