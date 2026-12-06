"use client";

import Link from "next/link";
import { VanShell } from "@/components/stock/VanShell";
import { fmtWhen } from "@/lib/client/stock";

/** Tech home for their van: what's due, then big buttons for the jobs they do on the phone. */
export default function StockHome() {
  return (
    <VanShell title="MY VAN" back="/jobs">
      {(d) => {
        const under = d.pars.filter((p) => p.qty != null && p.qty < p.min).length;
        const btn = "tap grid place-items-center border-2 border-ink font-bold text-lg min-h-14";
        return (
          <div className="space-y-3" data-testid="stock-home">
            <div>
              <h1 className="text-2xl font-bold">{d.van.name}</h1>
              <p className="text-sm text-muted">
                {d.pars.length} items on the van list · last count {fmtWhen(d.lastCountAt)}
                {under ? ` · ${under} under min` : ""}
              </p>
            </div>
            {(d.reminders?.length || 0) > 0 && (
              <Link href="/stock/reminders" className="block border-2 border-danger bg-white p-3 font-bold" data-testid="van-reminders-banner">
                🔔 {d.reminders!.filter((r) => r.status === "open").length} restock reminder(s) open{d.reminders!.some((r) => r.status === "ordered") ? ` · ${d.reminders!.filter((r) => r.status === "ordered").length} on order` : ""}: {d.reminders!.slice(0, 3).map((r) => r.description).join(", ")}
              </Link>
            )}
            {d.transfers.length > 0 && (
              <Link href="/stock/restock" className="block border-2 border-ink bg-sun p-3 font-bold" data-testid="restock-banner">
                📦 Restock from the workshop waiting: confirm what you got ({d.transfers.length})
              </Link>
            )}
            {d.pending.length > 0 && (
              <Link href="/stock/used#suggested" className="block border-2 border-ink bg-white p-3 font-bold" data-testid="pending-banner">
                🧾 {d.pending.length} item(s) from your ServiceM8 jobs to confirm as used
              </Link>
            )}
            {(d.due.toolCheck || d.due.vanCheck) && (
              <p className="border-2 border-ink bg-amber-50 p-3 text-sm font-bold" data-testid="due-banner">
                Due this month: {[d.due.toolCheck && "tool check", d.due.vanCheck && "van check (photos + safety)"].filter(Boolean).join(" and ")}
              </p>
            )}
            <Link href="/stock/count" className={`${btn} bg-sun`} data-testid="count-link">✅ Count my van</Link>
            <Link href="/stock/used" className={`${btn} bg-ink text-sun min-h-20 text-2xl`} data-testid="used-link">➖ Used stock</Link>
            {d.tomorrow.length > 0 && <p className="text-sm border-2 border-ink bg-white p-2" data-testid="home-tomorrow">📦 You'll get tomorrow: {d.tomorrow.map((t) => `${t.need} × ${t.description}`).join(", ")}</p>}
            <Link href="/stock/wholesaler" className={`${btn} bg-white`} data-testid="wholesaler-link">🛒 Heading to the wholesaler?</Link>
            <Link href="/stock/reminders" className={`${btn} bg-white`} data-testid="reminders-link">🔔 Restock reminders · ran out / low</Link>
            <Link href="/stock/stockout" className={`${btn} bg-white`} data-testid="stockout-link">🚐 Wasn't on the van (stockout)</Link>
            <div className="grid grid-cols-2 gap-3">
              <Link href="/stock/tools" className={`${btn} bg-white text-base`}>🔧 Tool check{d.due.toolCheck ? " •" : ""}</Link>
              <Link href="/stock/van-check" className={`${btn} bg-white text-base`}>📸 Van check{d.due.vanCheck ? " •" : ""}</Link>
            </div>
            {d.admin && <Link href="/admin/stock" className="block text-center underline font-bold mt-2">Office stock →</Link>}
          </div>
        );
      }}
    </VanShell>
  );
}
