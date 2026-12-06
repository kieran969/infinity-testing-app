"use client";

import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { btn, btnSun, card } from "@/components/stock/Office";
import { api, postJson } from "@/lib/client/fetch";
import { FEATURE_LABEL, TECH_FEATURES, type Checkin, type TechLog, type TechSettings } from "@/lib/tech/types";

type Overview = { settings: TechSettings; open: Checkin[]; log: TechLog[] };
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
  useEffect(() => void load(), [load]);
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
            <p className="text-xs text-muted">Job numbers, comma separated. Start with the TEST job only.</p>
            <div className="flex gap-2 mt-1">
              <input value={jobs} onChange={(e) => setJobs(e.target.value)} className="flex-1 border-2 border-ink p-2" data-testid="allow-jobs" />
              <button type="button" className={btnSun} onClick={() => save({ allowJobs: jobs.split(/[\s,]+/).filter(Boolean) }, "Job list saved.")}>Save</button>
            </div>
            <label className="flex items-center gap-2 mt-4 font-bold">
              <input type="checkbox" className="w-5 h-5" checked={s.allJobs} onChange={(e) => (!e.target.checked || confirm("Switch the tech tools on for EVERY job? Techs' check-ins, photos, notes, materials and completions will go to ServiceM8 on all jobs.")) && save({ allJobs: e.target.checked }, e.target.checked ? "On for all jobs." : "Back to the job list only.")} data-testid="all-jobs" />
              All jobs (switch on only after testing)
            </label>
            <h2 className="font-bold mt-4">Forgotten check-out pushes</h2>
            <p className="text-sm">Push after {s.remindAfterHours} h on site or from {s.remindFromHour}:00 (Perth), then every {s.remindEveryMin} min until they check out. Nothing is ever auto-closed. Quiet 22:00–06:00.</p>
            <button type="button" className={`${btn} mt-2`} onClick={async () => { const r = await postJson("/api/admin/tech", { op: "run-reminders" }); setMsg(`Reminders run: ${JSON.stringify(r.data)}`); }}>Run reminders now</button>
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
