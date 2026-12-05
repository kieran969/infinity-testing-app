"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api } from "@/lib/client/fetch";

type Claim = {
  id: string;
  status: string;
  statusLabel: string;
  jobNumber: string;
  rma: string | null;
  updatedAt: string;
  createdAt: string;
  businessDaysSinceUpdate: number;
  overdue: boolean;
  claim: { customer: { name: string }; equipment: { brand: string; model: string; serial: string; type: string }; eligibility: string; eligibilityDetail?: { summary: string } };
};

const ELIG: Record<string, string> = { in_warranty: "In warranty", expired: "Expired", unknown: "Term unknown", not_our_install: "Not our install", external_fault: "External cause" };

/** Office: every open warranty claim, its stage and how long since the last update (flag over 10 business days). */
export default function WarrantyListPage() {
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ claims: Claim[] }>(`/api/warranty/claims?status=${filter}`).then((r) => {
      if (r.ok) setClaims(r.data.claims);
      else setError(r.status === 403 ? "Warranty claims need an admin PIN." : r.data.error || "Could not load.");
    });
  }, [filter]);
  const sorted = [...(claims || [])].sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.businessDaysSinceUpdate - a.businessDaysSinceUpdate);
  return (
    <>
      <Header back="/admin" title="WARRANTY" />
      <main className="p-4 pb-24">
        <h1 className="text-2xl font-bold">Warranty claims</h1>
        <p className="text-sm mt-1">From the Warranty Claim form. The Warranty bot updates the stage; each change is also a ServiceM8 diary note.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {(["open", "all"] as const).map((f) => (
            <button key={f} type="button" className={`tap font-bold border-2 border-ink ${filter === f ? "bg-ink text-white" : "bg-white"}`} onClick={() => setFilter(f)}>
              {f === "open" ? "Open" : "All"}
            </button>
          ))}
        </div>
        {error && <p className="mt-3 border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {claims && !claims.length && <p className="mt-4">No {filter === "open" ? "open " : ""}claims.</p>}
        {claims && claims.some((c) => c.overdue) && (
          <p className="mt-3 border-2 border-danger bg-red-50 text-danger font-bold p-3" data-testid="overdue-banner">
            {claims.filter((c) => c.overdue).length} claim(s) with no update for over 10 business days: escalate.
          </p>
        )}
        <ul className="mt-3 space-y-2" data-testid="warranty-list">
          {sorted.map((c) => (
            <li key={c.id}>
              <Link href={`/admin/warranty/${c.id}`} className={`block bg-white border-2 p-3 ${c.overdue ? "border-danger" : "border-ink"}`}>
                <div className="flex justify-between gap-2">
                  <b>
                    Job {c.jobNumber} · {c.claim.equipment.brand} {c.claim.equipment.model}
                  </b>
                  <span className="text-xs font-bold bg-ink text-sun px-2 py-0.5 h-fit whitespace-nowrap">{c.statusLabel}</span>
                </div>
                <p className="text-sm">{c.claim.customer.name}</p>
                <p className="text-sm">
                  {ELIG[c.claim.eligibility] || c.claim.eligibility}
                  {c.rma ? ` · RMA ${c.rma}` : ""}
                </p>
                <p className={`text-sm font-bold ${c.overdue ? "text-danger" : "text-muted"}`}>
                  {c.businessDaysSinceUpdate === 0 ? "Updated today" : `${c.businessDaysSinceUpdate} business day${c.businessDaysSinceUpdate === 1 ? "" : "s"} since the last update`}
                  {c.overdue ? " · OVER 10: ESCALATE" : ""}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
