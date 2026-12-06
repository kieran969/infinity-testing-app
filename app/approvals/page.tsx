"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import type { Variation } from "@/lib/site/types";

/** Everything waiting on a customer signature (mine; the office sees all). */
export default function ApprovalsPage() {
  const [vars, setVars] = useState<Variation[] | null>(null);
  useEffect(() => {
    fetch("/api/site?op=awaiting")
      .then((r) => (r.ok ? r.json() : { variations: [] }))
      .then((d: { variations: Variation[] }) => setVars(d.variations || []))
      .catch(() => setVars([]));
  }, []);
  return (
    <>
      <Header back="/home" title="AWAITING APPROVAL" />
      <main className="p-4 max-w-lg mx-auto">
        {!vars && <p>Loading…</p>}
        {vars?.length === 0 && <p className="text-muted">Nothing waiting on a customer.</p>}
        <ul className="space-y-2">
          {vars?.map((v) => (
            <li key={v.id}>
              <Link href={`/jobs/${v.jobUuid}/${v.kind === "layout" ? "layout" : "variation"}?id=${v.id}`} className="block border-2 border-ink bg-white p-3">
                <span className="flex justify-between font-bold">
                  <span>Job {v.jobNumber}</span>
                  <span className="text-xs bg-sun px-2">{v.kind === "layout" ? "Layout change" : "Variation"}</span>
                </span>
                <span className="block text-sm">{v.customer || v.address}</span>
                <span className="block text-xs text-muted">Raised {new Date(v.createdAt).toLocaleString("en-AU", { timeZone: "Australia/Perth" })} by {v.createdByName}</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
