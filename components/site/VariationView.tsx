"use client";

import { useState } from "react";
import type { RawPhoto } from "@/lib/client/stock";
import { sendSite, shareOrSms } from "@/lib/client/site";
import { variationTotalsClient } from "./totals";
import type { Variation } from "@/lib/site/types";
import { SignStep } from "./SignStep";

/** An existing variation / layout approval: status, details, and (while awaiting) sign or share again. */
export function VariationView({ v, phone, onChange }: { v: Variation; phone?: string; onChange: (v: Variation) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const t = variationTotalsClient(v.lines);
  async function sign(signerName: string, signature: RawPhoto) {
    setBusy(true);
    const res = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "variation-sign", id: v.id, signerName, signature }) }).catch(() => null);
    setBusy(false);
    if (!res) {
      // No signal: queue the signature against this variation.
      await sendSite({ op: "variation", label: "Signature", body: { reSign: v.id }, sign: { signerName, signature } });
      return setMsg("Saved on the phone. It will sync when you have signal.");
    }
    const d = await res.json();
    if (!res.ok) return setMsg(d.error || "Could not save.");
    onChange(d.variation);
  }
  async function link() {
    setBusy(true);
    const res = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "variation-link", id: v.id }) });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return setMsg(d.error || "Could not make the link.");
    const how = await shareOrSms(`Hi, it's Infinity Electrical & Solar about job ${v.jobNumber}. Please review and approve the ${v.kind === "layout" ? "panel layout change" : "variation"} here:`, d.url, phone).catch(() => "copied" as const);
    setMsg(how === "shared" ? "Link shared. The job shows “awaiting customer approval” until they sign." : `Link: ${d.url}`);
  }
  return (
    <div data-testid="variation-view">
      <p className={`mt-2 inline-block px-2 py-1 text-sm font-bold ${v.status === "signed" ? "bg-ok text-white" : v.status === "awaiting" ? "bg-sun" : "bg-line"}`} data-testid="variation-status">
        {v.status === "signed" ? `Signed by ${v.signerName} ${new Date(v.signedAt || "").toLocaleString("en-AU", { timeZone: "Australia/Perth" })}${v.signedVia === "link" ? " (approve link)" : ""}` : v.status === "awaiting" ? "Awaiting customer approval" : "Cancelled"}
      </p>
      {v.kind === "variation" ? (
        <ul className="mt-3 text-sm">
          {v.lines.map((l, i) => (
            <li key={i} className="flex justify-between border-b border-line py-1">
              <span>{l.qty} × {l.name}</span>
              <span className="font-bold">{l.price == null ? "Price TBC" : `$${(l.price * l.qty).toFixed(2)}`}</span>
            </li>
          ))}
          <li className="flex justify-between py-1 font-bold"><span>Total inc GST</span><span>${t.incGst.toFixed(2)}{t.unpriced ? " + TBC" : ""}</span></li>
        </ul>
      ) : (
        v.layout && (
          <div className="mt-3 text-sm">
            <img src={`/api/stock/photo/${v.layout.markupPhotoId}`} alt="Marked-up layout" className="w-full border-2 border-ink" />
            <p className="mt-2"><b>Reason:</b> {v.layout.reasons.join(", ")}</p>
            <p><b>Production impact:</b> {v.layout.productionImpact || "None expected"}</p>
          </div>
        )
      )}
      {v.reason && <p className="mt-2 text-sm"><b>Notes:</b> {v.reason}</p>}
      {v.photoIds.length > 0 && (
        <div className="mt-2 flex gap-1 overflow-x-auto">
          {v.photoIds.map((p) => <img key={p} src={`/api/stock/photo/${p}`} alt="" className="h-20 w-20 object-cover border border-ink" />)}
        </div>
      )}
      <a href={`/api/site/variation/${v.id}/pdf`} target="_blank" rel="noreferrer" className="mt-3 tap grid place-items-center border-2 border-ink font-bold bg-white" data-testid="variation-pdf">📄 {v.status === "signed" ? "Signed PDF" : "Preview PDF"}</a>
      {v.writeback && (
        <p className="mt-2 text-xs text-muted" data-testid="writeback">
          ServiceM8: {v.writeback.mode === "live" ? (v.writeback.ok ? "saved to the job" : `failed (${v.writeback.error}); the office was told`) : v.writeback.mode === "dry-run" ? "dry run (live write-back is off): the PDF, note and line items were prepared, not sent" : "mock (test mode)"}
        </p>
      )}
      {msg && <p className="mt-2 text-sm font-bold" data-testid="variation-msg">{msg}</p>}
      {v.status === "awaiting" && <SignStep kind={v.kind} busy={busy} onSign={sign} onLink={link} />}
    </div>
  );
}
