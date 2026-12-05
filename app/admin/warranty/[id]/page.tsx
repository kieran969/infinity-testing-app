"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api } from "@/lib/client/fetch";
import { perthDay, perthTime } from "@/lib/timesheets/time";

type Entry = { id: number; at: string; state: string; note: string; actor: string; rma: string | null; tracking: string | null; eta: string | null; invoice_ref: string | null; next_action: string | null; servicem8: Record<string, unknown> | null };
type View = {
  id: string;
  status: string;
  statusLabel: string;
  jobNumber: string;
  jobUuid: string;
  rma: string | null;
  tracking: string | null;
  eta: string | null;
  invoiceRef: string | null;
  businessDaysSinceUpdate: number;
  overdue: boolean;
  isTest: boolean;
  nextAction: string | null;
  links: { pdf: string | null; json: string | null };
  claim: {
    customer: { name: string; preferredChannel: string };
    site: string;
    installer: string;
    installDate: string;
    failureDate: string;
    attendanceDate: string;
    tech: { name: string };
    equipment: { type: string; brand: string; model: string; serial: string; firmware: string };
    fault: { description: string; codes: string[]; troubleshooting: string };
    outcome: { action: string; safeToLeave: string; accessNotes: string };
    eligibilityDetail: { summary: string; claimDeadline: string | null; warnings: string[] };
    brandRoute: { route: string; claimWindow: string } | null;
    photos: { slot: string; caption: string; url: string | null }[];
    history: Entry[];
  };
};

const au = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "-");
const stamp = (iso: string) => `${au(perthDay(iso))} ${perthTime(iso)}`;
const LABEL: Record<string, string> = {
  submitted: "Submitted by tech", received_by_bot: "Received by Warranty bot", lodged: "Lodged", info_requested: "Info requested", rma_issued: "RMA issued",
  replacement_approved: "Replacement approved", rejected: "Rejected", shipped: "Shipped", delivered: "Delivered to site", return_install_booked: "Return install booked",
  installed: "Installed", old_unit_returned: "Old unit returned", labour_claimed: "Labour claimed", client_invoiced: "Client invoiced", closed: "Closed",
};

/** Office: one claim with its history (newest first). */
export default function WarrantyClaimPage() {
  const params = useParams<{ id: string }>();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<View>(`/api/warranty/claims/${params.id}`).then((r) => (r.ok ? setView(r.data) : setError(r.data.error || "Could not load.")));
  }, [params.id]);
  const c = view?.claim;
  return (
    <>
      <Header back="/admin/warranty" title="CLAIM" />
      <main className="p-4 pb-24">
        {error && <p className="border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {view && c && (
          <>
            {view.isTest && <p className="mb-2 bg-amber-400 px-2 py-1 font-bold">TEST CLAIM: fake data, never written to ServiceM8</p>}
            <h1 className="text-2xl font-bold leading-tight">
              Job {view.jobNumber}: {c.equipment.brand} {c.equipment.model}
            </h1>
            <p className="mt-1">
              <span className="text-xs font-bold bg-ink text-sun px-2 py-0.5">{view.statusLabel}</span>{" "}
              <span className={`text-sm font-bold ${view.overdue ? "text-danger" : "text-muted"}`}>
                {view.businessDaysSinceUpdate} business days since the last update{view.overdue ? ": ESCALATE" : ""}
              </span>
            </p>
            <div className={`mt-3 border-l-4 px-3 py-2 text-sm ${/^In warranty/.test(c.eligibilityDetail.summary) ? "border-ok bg-green-50" : "border-danger bg-red-50"}`}>
              <b>{c.eligibilityDetail.summary}</b>
              {c.eligibilityDetail.claimDeadline && <p>Claim deadline {au(c.eligibilityDetail.claimDeadline)}</p>}
              {c.eligibilityDetail.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
            <dl className="mt-3 bg-white border-2 border-ink p-3 text-sm grid grid-cols-[8rem_1fr] gap-y-1">
              <dt className="text-muted">Customer</dt>
              <dd>{c.customer.name} (updates by {c.customer.preferredChannel || "-"})</dd>
              <dt className="text-muted">Site</dt>
              <dd>{c.site}</dd>
              <dt className="text-muted">Item</dt>
              <dd>
                {c.equipment.type} · S/N {c.equipment.serial || "-"}
              </dd>
              <dt className="text-muted">Installed</dt>
              <dd>
                {au(c.installDate)} by {c.installer}
              </dd>
              <dt className="text-muted">Fault started</dt>
              <dd>{au(c.failureDate)}</dd>
              <dt className="text-muted">Attended</dt>
              <dd>
                {au(c.attendanceDate)} · {c.tech.name}
              </dd>
              <dt className="text-muted">Fault</dt>
              <dd>
                {c.fault.codes.join(", ")} {c.fault.description}
              </dd>
              <dt className="text-muted">Left on site</dt>
              <dd>
                {c.outcome.action} · safe: {c.outcome.safeToLeave}
              </dd>
              {c.outcome.accessNotes && (
                <>
                  <dt className="text-muted">Access</dt>
                  <dd>{c.outcome.accessNotes}</dd>
                </>
              )}
              <dt className="text-muted">RMA / tracking</dt>
              <dd>
                {view.rma || "-"} / {view.tracking || "-"}
                {view.eta ? ` · ETA ${view.eta}` : ""}
              </dd>
              {view.nextAction && (
                <>
                  <dt className="text-muted">Next action</dt>
                  <dd className="font-bold">{view.nextAction}</dd>
                </>
              )}
              {c.brandRoute && (
                <>
                  <dt className="text-muted">Route</dt>
                  <dd>{c.brandRoute.route}</dd>
                </>
              )}
            </dl>
            <p className="mt-2 text-sm">
              {view.links.pdf && (
                <a className="underline font-bold" href={view.links.pdf} target="_blank" rel="noreferrer">
                  Claim PDF
                </a>
              )}
              {view.links.json && (
                <>
                  {" · "}
                  <a className="underline font-bold" href={view.links.json} target="_blank" rel="noreferrer">
                    Claim JSON
                  </a>
                </>
              )}
              {" · "}
              {c.photos.length} photo(s)
            </p>
            <h2 className="mt-5 text-xl font-bold">History</h2>
            <ol className="mt-2 border-l-4 border-ink pl-3 space-y-3" data-testid="warranty-history">
              {[...c.history].reverse().map((h) => (
                <li key={h.id}>
                  <p className="font-bold">{LABEL[h.state] || h.state}</p>
                  <p className="text-xs text-muted">
                    {stamp(h.at)} AWST · {h.actor.replace(/^office:/, "Office: ")}
                  </p>
                  {h.note && <p className="text-sm">{h.note}</p>}
                  <p className="text-sm">
                    {[h.rma && `RMA ${h.rma}`, h.tracking && `Tracking ${h.tracking}`, h.eta && `ETA ${h.eta}`, h.invoice_ref && `Invoice ${h.invoice_ref}`, h.next_action && `Next: ${h.next_action}`].filter(Boolean).join(" · ")}
                  </p>
                  {h.servicem8 && (
                    <p className="text-xs text-muted">
                      ServiceM8:{" "}
                      {h.servicem8.mode === "test"
                        ? "TEST, not written (would write: diary note" + ((h.servicem8.wouldWrite as { job?: unknown })?.job ? ", job fields" : "") + ")"
                        : h.servicem8.noteUuid
                          ? "diary note added"
                          : h.servicem8.noteError
                            ? `note failed (${String(h.servicem8.noteError)})`
                            : "-"}
                      {h.servicem8.mode === "mock" ? " (mock)" : ""}
                      {h.servicem8.webhook ? ` · webhook ${String((h.servicem8.webhook as { status?: number }).status ?? "error")}` : ""}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </main>
    </>
  );
}
