"use client";

import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { api, postJson } from "@/lib/client/fetch";
import { perthDay, perthTime } from "@/lib/timesheets/time";

type Row = { id: string; name: string; role: string; timesheet: boolean; mobile: string; hasMobile: boolean; signedIn: boolean; lastSeen: string | null; remindersOn: boolean; devices: number; lastCheckIn: string | null; pinChangedAt: string | null };
type Data = { staff: Row[]; remindersOn: number; timesheetStaff: number; signedIn: number };
type Reset = { id: string; name: string; pin: string; mobile: string; sms: string; synced: boolean };

const when = (iso: string | null) => {
  if (!iso) return "never";
  const d = perthDay(iso);
  const today = perthDay();
  return `${d === today ? "today" : `${d.slice(8, 10)}/${d.slice(5, 7)}`} ${perthTime(iso)}`;
};
const Pill = ({ on, yes, no }: { on: boolean; yes: string; no: string }) => (
  <span className={`inline-block px-2 py-0.5 text-xs font-bold ${on ? "bg-ok text-white" : "bg-red-50 text-danger border border-danger"}`}>{on ? yes : no}</span>
);

/** Office only: hand out PINs from the admin's own phone. A new PIN is shown once and never again. */
export default function StaffPinsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState<Reset | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Data>("/api/admin/staff");
    if (r.ok) setData(r.data);
    else if (r.status === 403) setError("Staff & PINs needs an admin PIN.");
    else if (r.status !== 401) setError(r.data.error || "Could not load.");
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function reset(row: Row) {
    if (!confirm(`Give ${row.name} a new PIN? Their old PIN stops working and their phone is signed out.`)) return;
    setBusy(row.id);
    const r = await postJson(`/api/admin/staff/${row.id}/pin`, {});
    setBusy("");
    if (!r.ok) return alert(r.data.error || "Could not reset the PIN.");
    setCopied(false);
    setShown(r.data as unknown as Reset);
    load();
  }

  const smsHref = (s: Reset) => `sms:${s.mobile}?&body=${encodeURIComponent(s.sms)}`;

  return (
    <>
      <Header title="OFFICE · STAFF & PINS" back="/admin" />
      <main className="max-w-xl mx-auto p-3 pb-28">
        {error && <p className="mt-3 border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {data && (
          <div className="grid grid-cols-2 gap-2 mt-1" data-testid="staff-summary">
            <div className="bg-white border-2 border-ink p-3 text-center">
              <p className="text-xs tracking-widest text-black/50">REMINDERS ON</p>
              <p className="text-2xl font-bold">{data.remindersOn} of {data.timesheetStaff}</p>
            </div>
            <div className="bg-white border-2 border-ink p-3 text-center">
              <p className="text-xs tracking-widest text-black/50">SIGNED IN</p>
              <p className="text-2xl font-bold">{data.signedIn} of {data.timesheetStaff}</p>
            </div>
          </div>
        )}
        {data?.staff.map((s) => (
          <section key={s.id} className="mt-3 bg-white border-2 border-ink p-3" data-testid="staff-card">
            <div className="flex justify-between items-start gap-2">
              <div>
                <p className="font-bold text-lg leading-tight">{s.name}</p>
                <p className="text-xs text-black/60">{s.role === "admin" ? "Admin / approver" : "Staff"}{s.mobile ? ` · ${s.mobile}` : " · no mobile in ServiceM8"}</p>
              </div>
              <button type="button" disabled={busy === s.id} className="tap px-3 bg-ink text-white font-bold text-sm" onClick={() => reset(s)} data-testid={`reset-${s.id}`}>
                {busy === s.id ? "…" : "Reset PIN"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1 mt-2">
              <Pill on={s.signedIn} yes="Signed in on a phone" no="Not signed in" />
              {s.timesheet && <Pill on={s.remindersOn} yes={`Reminders on${s.devices > 1 ? ` (${s.devices})` : ""}`} no="Reminders off" />}
            </div>
            <p className="text-xs text-black/60 mt-2">
              {s.timesheet && <>Last check-in: <b>{when(s.lastCheckIn)}</b> · </>}Last used: {when(s.lastSeen)}{s.pinChangedAt ? ` · PIN reset ${when(s.pinChangedAt)}` : ""}
            </p>
          </section>
        ))}
        <p className="mt-4 text-xs text-black/60">PINs are stored scrambled and can't be looked up. Reset gives a new one, shown once. Times AWST.</p>
      </main>

      {shown && (
        <div className="fixed inset-0 z-50 bg-black/60 grid place-items-end sm:place-items-center" data-testid="pin-dialog">
          <div className="bg-[#f5f3ed] w-full max-w-md p-4 safe-bottom">
            <p className="text-sm text-black/60">New PIN for</p>
            <p className="text-xl font-bold">{shown.name}</p>
            <p className="text-5xl font-bold tracking-[0.2em] text-center my-4" data-testid="new-pin">{shown.pin}</p>
            <p className="text-sm font-bold text-danger text-center">Shown once only. Their old phone is signed out.</p>
            <div className="grid gap-2 mt-4">
              <button
                type="button"
                className="tap bg-sun font-bold"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(shown.pin);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                    alert("Couldn't copy on this phone - write it down.");
                  }
                }}
                data-testid="copy-pin"
              >
                {copied ? "Copied ✓" : "Copy"}
              </button>
              {shown.mobile ? (
                <a className="tap grid place-items-center bg-ink text-white font-bold" href={smsHref(shown)} data-testid="text-pin">
                  Text it to them
                </a>
              ) : (
                <p className="text-sm text-center">No mobile in ServiceM8 for them - tell them in person.</p>
              )}
              <p className="text-xs text-black/60">"Text it to them" opens Messages on this phone with the PIN and the app link filled in. You press Send.</p>
              <button type="button" className="tap border-2 border-ink bg-white font-bold" onClick={() => setShown(null)} data-testid="pin-done">
                Done (hide the PIN)
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
