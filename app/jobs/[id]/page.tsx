"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { loadStaff, readProfile } from "@/lib/client/staff";
import { useParams, useRouter } from "next/navigation";
import { Header } from "@/components/Header";
import { ScanBanner } from "@/components/ScanBanner";
import { startJobScan, useJobScan } from "@/lib/client/job-scan";
import { kvDel, kvGet, kvSet } from "@/lib/client/db";
import { relatedTestValues } from "@/lib/client/related";
import { setAssistantContext } from "@/lib/client/assistant-context";
import { rememberJob } from "@/lib/client/stock";
import { JobTools } from "@/components/site/JobTools";
import { CheckInBar, CheckinHistory, CompleteLink, DocumentsTab, JobOutbox, MaterialsTab, NotEnabled, NotesTab, PhotosTab } from "@/components/tech/TechTools";
import { canUse, useTechState } from "@/lib/client/tech";
import { draftKeyFor, formsDone, groups, startValues, suggestedGroup } from "@/lib/forms/runtime";
import type { SheetDraft } from "@/lib/sheets/types";

type Job = { uuid: string; jobNumber: string; address: string; companyName: string; description: string; status: string; purchaseOrder?: string; contact?: { name: string; phone: string; email: string } };
type Note = { uuid: string; note: string; createDate?: string };
type Tab = "job" | "docs" | "photos" | "notes" | "materials";
const TABS: [Tab, string][] = [["job", "Job"], ["docs", "Docs"], ["photos", "Photos"], ["notes", "Notes"], ["materials", "Materials"]];
type Att = { uuid: string; name: string; fileType?: string; timestamp?: string; kind?: "image" | "pdf" | "other" };

export default function JobPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [job, setJob] = useState<Job | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [attachments, setAttachments] = useState<Att[]>([]);
  const [group, setGroup] = useState("");
  const [variant, setVariant] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const scan = useJobScan(params.id);
  const tech = useTechState(params.id);
  const [tab, setTab] = useState<Tab>("job");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.some(([k]) => k === t)) setTab(t);
  }, []);
  // The ServiceM8 "opened" tick on today's booking, like the ServiceM8 app does when a tech opens the job.
  useEffect(() => {
    if (!canUse(tech.state, "checkin") || typeof navigator !== "undefined" && navigator.onLine === false) return;
    fetch("/api/tech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "opened", jobUuid: params.id }) }).catch(() => undefined);
  }, [tech.state, params.id]);

  // Download the staff list while online so the technician pickers work offline on site.
  useEffect(() => {
    void loadStaff();
  }, []);

  useEffect(() => {
    fetch(`/api/jobs/${params.id}`)
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/");
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (!data) return;
        if (data.error) setError(data.error);
        setJob(data.job);
        setNotes(data.notes || []);
        setAttachments(data.attachments || []);
        if (data.job) {
          const wanted = new URLSearchParams(window.location.search).get("form");
          setGroup(wanted && groups().some((g) => g.group === wanted) ? wanted : suggestedGroup(data.job));
          rememberJob(data.job.jobNumber);
          setAssistantContext({ jobId: params.id, job: { jobNumber: data.job.jobNumber, address: data.job.address, clientName: data.job.companyName, description: data.job.description } });
        }
        if (data.job && data.vision === "openai") startJobScan(params.id, data.attachments || []);
      })
      .catch(() => setError("Could not load this job."));
  }, [params.id, router]);

  useEffect(() => {
    const ids = groups().flatMap((g) => g.forms.map((f) => f.template.id));
    Promise.all(ids.map(async (id) => [id, !!(await kvGet(draftKeyFor(params.id, id)))] as const)).then((rows) => {
      const out: Record<string, boolean> = {};
      for (const [id, has] of rows) {
        const form = groups().flatMap((g) => g.forms).find((f) => f.template.id === id);
        // The commissioning sheet shares one legacy draft key across its variants.
        if (form?.template.kind === "form" || id === "solar-battery") out[id] = has;
      }
      setDrafts(out);
    });
  }, [params.id]);

  const done = formsDone(attachments);
  const currentGroup = groups().find((g) => g.group === group);
  const selected = currentGroup
    ? currentGroup.forms.find((f) => f.template.id === variant[currentGroup.group]) ||
      currentGroup.forms.find((f) => f.template.id.endsWith("solar-battery")) ||
      currentGroup.forms[0]
    : undefined;

  async function start() {
    if (!job || !selected) return;
    const id = selected.template.id;
    if (selected.usesPlates) {
      router.push(`/jobs/${job.uuid}/plates?template=${id}`);
      return;
    }
    setBusy(true);
    const key = draftKeyFor(job.uuid, id);
    const existing = await kvGet<SheetDraft>(key);
    if (!existing) {
      const profile = readProfile();
      const draft: SheetDraft = {
        jobId: job.uuid,
        templateId: id,
        values: {
          ...startValues(selected, job, profile, new Date(), selected.fromTest ? await relatedTestValues(job.uuid) : undefined),
          ...(id === "warranty-claim"
            ? Object.fromEntries(Object.entries((await kvGet<Record<string, string>>(`warranty-prefill:${job.uuid}`)) || (await kvGet<Record<string, string>>("warranty-prefill:any")) || {}).filter(([, v]) => v).map(([k, v]) => [k, { value: v, note: "From the fault finder" }]))
            : {}),
        },
        plates: {},
        signage: {},
        updatedAt: new Date().toISOString(),
      };
      await kvSet(key, draft);
      if (id === "warranty-claim") {
        await kvDel(`warranty-prefill:${job.uuid}`);
        await kvDel("warranty-prefill:any");
      }
    }
    router.push(`/jobs/${job.uuid}/sheet?t=${id}`);
  }

  if (!job) {
    return (
      <>
        <Header back="/jobs" title="JOB" />
        <main className="p-4">{error || "Loading job…"}</main>
      </>
    );
  }

  return (
    <>
      <Header back="/jobs" title={`JOB ${job.jobNumber}`} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-28">
        <p className="text-sm font-bold text-sun-deep">{job.status}</p>
        <h1 className="text-2xl font-bold leading-tight">{job.companyName}</h1>
        <p className="text-lg mt-1">{job.address}</p>
        <NotEnabled state={tech.state} />
        <CheckInBar job={job} state={tech.state} onChanged={() => setTimeout(tech.reload, 1500)} />
        <CheckinHistory state={tech.state} />
        <JobOutbox jobUuid={job.uuid} />
        <nav className="mt-4 grid grid-cols-5 border-2 border-ink sticky top-12 z-10 bg-white" data-testid="job-tabs">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)} data-testid={`tab-${k}`} className={`py-2 text-sm font-bold ${tab === k ? "bg-ink text-sun" : "bg-white"}`}>
              {label}{k === "docs" ? ` ${attachments.filter((a) => a.kind !== "image").length}` : k === "photos" ? ` ${attachments.filter((a) => a.kind === "image").length}` : k === "notes" ? ` ${notes.length}` : ""}
            </button>
          ))}
        </nav>
        {tab === "docs" && <DocumentsTab jobUuid={job.uuid} attachments={attachments} />}
        {tab === "photos" && <PhotosTab job={job} state={tech.state} attachments={attachments} />}
        {tab === "notes" && <NotesTab job={job} state={tech.state} notes={notes} />}
        {tab === "materials" && <MaterialsTab job={job} state={tech.state} />}
        {tab === "job" && (
        <>
        <p className="mt-4 whitespace-pre-wrap text-sm bg-surface border border-line p-3">{job.description}</p>
        <JobTools job={job} />
        <Link href={`/stock/used?job=${encodeURIComponent(job.jobNumber)}`} className="mt-3 tap grid place-items-center bg-ink text-sun font-bold" data-testid="job-used-stock">➖ Used stock on this job</Link>
        <CompleteLink job={job} state={tech.state} />
        <ScanBanner scan={scan} jobId={params.id} onRetry={() => startJobScan(params.id, attachments, { force: true })} />
        <h2 className="mt-6 text-xl font-bold">Documents done on this job</h2>
        <ul className="mt-2 space-y-1" data-testid="done-forms">
          {done.map((item) => (
            <li key={item.uuid} className="text-sm bg-white border border-line p-2 flex justify-between gap-2">
              <span className="font-bold">{item.name}</span>
              <span className="text-muted truncate">{item.timestamp?.slice(0, 16) || item.filename}</span>
            </li>
          ))}
          {done.length === 0 && <li className="text-sm text-muted">None saved by the app yet.</li>}
        </ul>
        <h2 className="mt-6 text-xl font-bold">Pick a form</h2>
        <div className="mt-3 space-y-2" data-testid="form-picker">
          {groups().map((g) => {
            const on = group === g.group;
            const count = done.filter((d) => d.group === g.group).length;
            const chosen = variant[g.group] || (g.forms.find((f) => f.template.id.endsWith("solar-battery")) || g.forms[0]).template.id;
            return (
              <div key={g.group} className={`border-2 ${on ? "border-ink bg-sun" : "border-line bg-white"}`}>
                <button type="button" data-testid={`form-${g.group}`} onClick={() => setGroup(g.group)} className="w-full text-left p-4">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-bold text-lg">{g.name}</span>
                    {count > 0 && <span className="text-xs font-bold bg-ok text-white px-2 py-1">Done ×{count}</span>}
                  </span>
                  <span className="block text-sm">{g.short}</span>
                </button>
                {on && g.forms.length > 1 && (
                  <div className="px-4 pb-4 grid grid-cols-3 gap-2" role="group" aria-label="System">
                    {g.forms.map((f) => (
                      <button
                        key={f.template.id}
                        type="button"
                        data-testid={`template-${f.template.id}`}
                        onClick={() => setVariant({ ...variant, [g.group]: f.template.id })}
                        className={`tap text-sm font-bold border-2 border-ink ${chosen === f.template.id ? "bg-ink text-sun" : "bg-white"}`}
                      >
                        {f.variant}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        </>
        )}
      </main>
      {tab === "job" && (
      <div className="fixed bottom-0 inset-x-0 bg-ink p-3 safe-bottom">
        <button type="button" data-testid="start-form" className="tap w-full max-w-lg mx-auto block bg-sun text-ink font-bold text-lg disabled:opacity-50" disabled={!selected || busy} onClick={start}>
          {selected ? (selected.usesPlates ? `${drafts[selected.template.id] ? "Continue" : "Start"}: data plates` : `${drafts[selected.template.id] ? "Continue" : "Start"} ${selected.groupName}`) : "Pick a form"}
        </button>
      </div>
      )}
    </>
  );
}
