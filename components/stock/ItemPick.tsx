"use client";

import { useMemo, useState } from "react";
import type { VanPar } from "@/lib/client/stock";

/** Search the van's items (no prices) and pick one. */
export function VanItemPick({ pars, value, onPick, allowFree = false, free, onFree }: { pars: VanPar[]; value: string; onPick: (id: string) => void; allowFree?: boolean; free?: string; onFree?: (t: string) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return pars.filter((p) => words.every((w) => `${p.description} ${p.sku} ${p.bin}`.toLowerCase().includes(w))).slice(0, 8);
  }, [pars, q]);
  const picked = pars.find((p) => p.itemId === value);
  return (
    <div>
      {picked ? (
        <div className="flex items-center justify-between border-2 border-ok bg-white p-2">
          <span className="font-bold text-sm">{picked.description}</span>
          <button type="button" className="underline text-sm" onClick={() => onPick("")}>change</button>
        </div>
      ) : (
        <>
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              onFree?.(e.target.value);
            }}
            placeholder={allowFree ? "Search the van list, or type what it was" : "Search, e.g. mc4, isolator"}
            className="w-full border-2 border-ink p-3 text-base"
            data-testid="item-search"
          />
          {list.length > 0 && (
            <ul className="border-2 border-t-0 border-ink bg-white divide-y divide-ink/10">
              {list.map((p) => (
                <li key={p.itemId}>
                  <button type="button" className="w-full text-left p-3 text-sm" onClick={() => onPick(p.itemId)}>
                    <b>{p.description}</b> <span className="text-muted">{p.bin}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {allowFree && free && !list.length && <p className="text-xs text-muted mt-1">Not on the van list: we'll log "{free}".</p>}
        </>
      )}
    </div>
  );
}
