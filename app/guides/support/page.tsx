"use client";

import { useState } from "react";
import { Header } from "@/components/Header";
import { NoContent, SupportCard, useGuides } from "@/components/site/guides-ui";

/** Brand tech support: verified numbers are tap-to-call; unverified ones are listed separately with a "check" badge. */
export default function SupportPage() {
  const g = useGuides();
  const [q, setQ] = useState("");
  const [showCheck, setShowCheck] = useState(false);
  const match = (b: string) => b.toLowerCase().includes(q.trim().toLowerCase());
  const shown = g?.support.filter((c) => c.show !== false && match(c.brand)) || [];
  const check = g?.support.filter((c) => c.show === false && match(c.brand)) || [];
  return (
    <>
      <Header back="/guides" title="BRAND SUPPORT" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <input className="tap w-full border-2 border-ink px-3 text-lg" placeholder="Brand, e.g. GoodWe" value={q} onChange={(e) => setQ(e.target.value)} data-testid="support-q" />
        <p className="mt-2 text-xs text-muted">Hours shown in Perth time (AWST, no daylight saving). Eastern-states lines often open an hour earlier in Perth from October to April.</p>
        {g && !g.support.length && <NoContent what="Brand support contacts" />}
        <ul className="mt-3 space-y-2" data-testid="support-list">
          {shown.map((c) => <li key={c.brand}><SupportCard c={c} /></li>)}
        </ul>
        {check.length > 0 && (
          <section className="mt-5">
            <button type="button" className="tap w-full border-2 border-dashed border-ink font-bold" onClick={() => setShowCheck(!showCheck)} data-testid="support-unverified">
              {showCheck ? "Hide" : "Show"} {check.length} unverified brand{check.length === 1 ? "" : "s"} (check first)
            </button>
            {showCheck && <ul className="mt-2 space-y-2">{check.map((c) => <li key={c.brand}><SupportCard c={c} /></li>)}</ul>}
          </section>
        )}
      </main>
    </>
  );
}
