"use client";

import { useState } from "react";
import { card, Err, OfficeShell, useOffice, type Loc } from "@/components/stock/Office";

type VC = { id: string; locationId: string; month: string; at: string; signedName: string; photos: { left?: string; right?: string; rear?: string }; checklist: Record<string, string>; notes: string; fails: number };

/** Monthly van checks: this month next to the previous one (photos side by side + checklist). */
export default function ChecksPage() {
  const [loc, setLoc] = useState("");
  const { data, error } = useOffice<{ checks: VC[]; locations: Loc[]; checklist: { key: string; label: string }[] }>("checks", loc ? `location=${loc}` : "");
  const vans = data?.locations.filter((l) => l.kind === "van") || [];
  const byVan = new Map<string, VC[]>();
  for (const c of data?.checks || []) byVan.set(c.locationId, [...(byVan.get(c.locationId) || []), c]);
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Perth", year: "numeric", month: "2-digit" }).format(new Date());
  return (
    <OfficeShell title="Monthly van checks" wide>
      <Err msg={error} />
      <select value={loc} onChange={(e) => setLoc(e.target.value)} className="border-2 border-ink p-2 bg-white mb-3">
        <option value="">All vans</option>
        {vans.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
      <p className="text-sm mb-3">Not done for {month}: {vans.filter((v) => !(byVan.get(v.id) || []).some((c) => c.month === month)).map((v) => v.name).join(", ") || "none 👍"}</p>
      {[...byVan.entries()].map(([vanId, checks]) => {
        const [cur, prev] = checks;
        return (
          <section key={vanId} className={`${card} mb-4`} data-testid="vancheck-compare">
            <h2 className="font-bold text-lg">{vans.find((v) => v.id === vanId)?.name || vanId}</h2>
            <div className="grid grid-cols-[auto_1fr_1fr] gap-2 text-xs items-center">
              <span></span>
              <b>{cur.month} · {cur.signedName}{cur.fails ? ` · ${cur.fails} fail` : ""}</b>
              <b className="text-muted">{prev ? `${prev.month} · ${prev.signedName}` : "no previous check"}</b>
              {(["left", "right", "rear"] as const).map((s) => (
                <Row key={s} label={s}>
                  <Img id={cur.photos[s]} />
                  <Img id={prev?.photos[s]} />
                </Row>
              ))}
              {data!.checklist.map((c) => (
                <Row key={c.key} label={c.label}>
                  <State v={cur.checklist[c.key]} />
                  <State v={prev?.checklist[c.key]} />
                </Row>
              ))}
            </div>
            {cur.notes && <p className="text-sm mt-2">Notes: {cur.notes}</p>}
          </section>
        );
      })}
      {data && !data.checks.length && <p className={card}>No van checks yet. Techs do them from My van → Van check.</p>}
    </OfficeShell>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <span className="font-bold capitalize max-w-40">{label}</span>
    {children}
  </>
);
const Img = ({ id }: { id?: string }) => (id ? <a href={`/api/stock/photo/${id}`} target="_blank"><img src={`/api/stock/photo/${id}`} alt="" className="w-full aspect-[4/3] object-cover border border-ink/30" /></a> : <span className="text-muted">–</span>);
const State = ({ v }: { v?: string }) => <span className={`font-bold ${v === "fail" ? "text-danger" : v === "ok" ? "text-ok" : "text-muted"}`}>{v === "fail" ? "FAIL" : v === "ok" ? "OK" : v === "na" ? "N/A" : "–"}</span>;
