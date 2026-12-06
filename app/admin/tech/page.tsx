"use client";

import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { btn, btnSun, card } from "@/components/stock/Office";
import { api, postJson } from "@/lib/client/fetch";
import { FEATURE_LABEL, TECH_FEATURES, type Checkin, type TechLog, type TechSettings } from "@/lib/tech/types";

type SmsStatus = { configured: boolean; connected: boolean; canSendSms: boolean; scope: string; connectedAt: string; connectedBy: string; expiresInMin: number | null; lastError: string; redirectUri: string };
type Overview = { settings: TechSettings; open: Checkin[]; log: TechLog[]; sms: SmsStatus | null };
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Perth", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Office: the tech tools that replace the ServiceM8 tech app. Per-feature switches, the test-job allowlist, open check-ins, sync log. */
export default function AdminTechPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [jobs, setJobs] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const r = await api<Overview>("/api/admin/tech?op=overview");
    if (r.ok) {
      setData(r.data);
      setJobs(r.data.settings.allowJobs.join(", "));
    } else setError(r.status === 403 ? "Needs an admin PIN." : r.data.error || "Could not load.");
  }, []);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const o = q.get("oauth");
    if (o === "ok") setMsg("ServiceM8 connected for texts.");
    else if (o === "signin") setError("Sign in as the office first, then press Connect.");
    else if (o === "error") setError(q.get("why") || "Could not connect ServiceM8.");
    if (o) window.history.replaceState({}, "", "/admin/tech");
    void load();
  }, [load]);
  async function save(patch: Partial<TechSettings>, ok: string) {
    setError("");
    const r = await postJson("/api/admin/tech", { op: "settings", ...patch });
    if (!r.ok) return setError(r.data.error || "Could not save.");
    setMsg(ok);
    await load();
  }
  const s = data?.settings;
  return (
    <>
      <Header back="/admin" title="TECH TOOLS" />
      <main className="px-4 py-4 max-w-2xl mx-auto pb-16 space-y-4">
        {error && <p className="text-danger font-bold">{error}</p>}
        {msg && <p className="text-ok font-bold" data-testid="tech-admin-msg">{msg}</p>}
        <p className="text-sm">These replace the ServiceM8 tech app. Everything a tech does here lands on the ServiceM8 job (job activity, attachments, diary notes, job materials, status). Writes only reach ServiceM8 for the switched-on features, on the jobs listed below, until &quot;All jobs&quot; is on.</p>
        {s && (
          <section className={card} data-testid="tech-switches">
            <h2 className="font-bold">Features</h2>
            {TECH_FEATURES.map((f) => (
              <label key={f} className="flex items-center gap-2 mt-2">
                <input type="checkbox" className="w-5 h-5" checked={s.features[f]} onChange={(e) => save({ features: { ...s.features, [f]: e.target.checked } }, `${FEATURE_LABEL[f]} ${e.target.checked ? "on" : "off"}.`)} data-testid={`feat-${f}`} />
                {FEATURE_LABEL[f]}
              </label>
            ))}
            <h2 className="font-bold mt-4">Jobs allowed to write to ServiceM8</h2>
            <p className="text-xs text-muted">Only used while "All jobs" is off. Job numbers, comma separated.</p>
            <div className="flex gap-2 mt-1">
              <input value={jobs} onChange={(e) => setJobs(e.target.value)} className="flex-1 border-2 border-ink p-2" data-testid="allow-jobs" />
              <button type="button" className={btnSun} onClick={() => save({ allowJobs: jobs.split(/[\s,]+/).filter(Boolean) }, "Job list saved.")}>Save</button>
            </div>
            <label className="flex items-center gap-2 mt-4 font-bold">
              <input type="checkbox" className="w-5 h-5" checked={s.allJobs} onChange={(e) => (!e.target.checked || confirm("Switch the tech tools on for EVERY job? Techs' check-ins, photos, notes, materials and completions will go to ServiceM8 on all jobs.")) && save({ allJobs: e.target.checked }, e.target.checked ? "On for all jobs." : "Back to the job list only.")} data-testid="all-jobs" />
              All jobs (every job writes to ServiceM8 when a tech acts)
            </label>
            <h2 className="font-bold mt-4">Forgotten check-out pushes</h2>
            <p className="text-sm">Push after {s.remindAfterHours} h on site or from {s.remindFromHour}:00 (Perth), then every {s.remindEveryMin} min until they check out. Nothing is ever auto-closed. Quiet 22:00–06:00.</p>
            <button type="button" className={`${btn} mt-2`} onClick={async () => { const r = await postJson("/api/admin/tech", { op: "run-reminders" }); setMsg(`Reminders run: ${JSON.stringify(r.data)}`); }}>Run reminders now</button>
          </section>
        )}
        {data?.sms && (
          <section className={card} data-testid="sms-connect">
            <h2 className="font-bold">ServiceM8 texts (on my way)</h2>
            <p className="text-sm mt-1" data-testid="sms-status">
              {data.sms.canSendSms
                ? `Connected${data.sms.connectedBy ? ` by ${data.sms.connectedBy}` : ""}${data.sms.connectedAt ? ` on ${when(data.sms.connectedAt)}` : ""}. On-my-way texts really send (through ServiceM8, logged in the job diary).`
                : data.sms.configured
                  ? "Not connected. On-my-way is a dry run: nothing is sent to customers."
                  : "Not set up. ServiceM8 needs an app registered first (the app id and secret aren't added yet). On-my-way is a dry run."}
            </p>
            {data.sms.lastError && <p className="text-sm text-danger font-bold mt-1" data-testid="sms-error">{data.sms.lastError}</p>}
            <p className="text-xs text-muted mt-1">Only used for the on-my-way text, only when a tech taps and confirms. Everything else uses the normal ServiceM8 connection. Permission asked: send texts (publish_sms) only.</p>
            <div className="flex gap-2 mt-2">
              {data.sms.configured ? (
                <a href="/api/sm8/oauth/start" data-nav="top" className={`${btnSun} inline-block`} data-testid="sms-connect-btn">{data.sms.connected ? "Reconnect ServiceM8" : "Connect ServiceM8 (for texts)"}</a>
              ) : (
                <span className={`${btn} opacity-60`}>Connect ServiceM8 (for texts)</span>
              )}
              {data.sms.connected && <button type="button" data-nav="top" className={btn} onClick={async () => { if (confirm("Disconnect ServiceM8 texts? On-my-way goes back to a dry run.")) { await postJson("/api/admin/tech", { op: "sms-disconnect" }); setMsg("Disconnected."); await load(); } }} data-testid="sms-disconnect">Disconnect</button>}
            </div>
            <p className="text-xs text-muted mt-2 break-all">Redirect address registered in ServiceM8: {data.sms.redirectUri}</p>
          </section>
        )}
        <section className={card} data-testid="tech-open">
          <h2 className="font-bold">Checked in now ({data?.open.length || 0})</h2>
          <ul className="text-sm mt-1">
            {(data?.open || []).map((c) => <li key={c.activityUuid}>{c.staffName} · job {c.jobNumber} · since {when(c.startAt)}{c.reminders ? ` · ${c.reminders} reminder(s)` : ""}</li>)}
          </ul>
        </section>
        <section className={card} data-testid="tech-log">
          <h2 className="font-bold">Sync log</h2>
          <ul className="text-xs mt-1 space-y-1">
            {(data?.log || []).map((l) => (
              <li key={l.id} className={l.ok ? "" : "text-danger font-bold"}>{when(l.at)} · {l.kind} · job {l.jobNumber} · {l.staffId} · {l.mode} · {l.ok ? "ok" : "FAILED"} · <span className="break-all">{l.detail}</span></li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
