"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Header } from "@/components/Header";
import { ScanBanner } from "@/components/ScanBanner";
import { startJobScan, useJobScan } from "@/lib/client/job-scan";
import { listTemplates } from "@/lib/sheets/load";

type Job = { uuid: string; jobNumber: string; address: string; companyName: string; description: string; status: string };
type Note = { uuid: string; note: string };
type Att = { uuid: string; name: string; fileType?: string; timestamp?: string; kind?: "image" | "pdf" | "other" };

export default function JobPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [job, setJob] = useState<Job | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [attachments, setAttachments] = useState<Att[]>([]);
  const [templateId, setTemplateId] = useState("solar-battery");
  const [error, setError] = useState("");
  const scan = useJobScan(params.id);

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
        if (data.job && data.vision === "openai") startJobScan(params.id, data.attachments || []);
      })
      .catch(() => setError("Could not load this job."));
  }, [params.id, router]);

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
        <p className="mt-4 whitespace-pre-wrap text-sm bg-surface border border-line p-3">{job.description}</p>
        <h2 className="mt-6 font-bold">Notes</h2>
        <ul className="mt-2 space-y-2">
          {notes.map((note) => (
            <li key={note.uuid} className="text-sm bg-white border border-line p-3 whitespace-pre-wrap">
              {note.note}
            </li>
          ))}
          {notes.length === 0 && <li className="text-sm text-muted">No notes on this job.</li>}
        </ul>
        <h2 className="mt-6 font-bold">Photos on the job</h2>
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {attachments.filter((att) => att.kind !== "pdf" && att.kind !== "other").map((att) => (
            <img key={att.uuid} src={`/api/jobs/${job.uuid}/attachment/${att.uuid}`} alt={att.name} loading="lazy" decoding="async" className="h-24 w-24 shrink-0 object-cover border-2 border-ink" />
          ))}
          {attachments.length === 0 && <p className="text-sm text-muted">No photos yet.</p>}
        </div>
        <ScanBanner scan={scan} jobId={params.id} onRetry={() => startJobScan(params.id, attachments, { force: true })} />
        <h2 className="mt-6 text-xl font-bold">Sheet</h2>
        <div className="mt-3 space-y-2">
          {listTemplates().map((template) => (
            <button
              key={template.id}
              type="button"
              data-testid={`template-${template.id}`}
              onClick={() => setTemplateId(template.id)}
              className={`w-full text-left p-4 border-2 ${templateId === template.id ? "border-ink bg-sun" : "border-line bg-white"}`}
            >
              <span className="font-bold text-lg">{template.name}</span>
              <span className="block text-sm">{template.short}</span>
            </button>
          ))}
        </div>
      </main>
      <div className="fixed bottom-0 inset-x-0 bg-ink p-3 safe-bottom">
        <button
          type="button"
          className="tap w-full max-w-lg mx-auto block bg-sun text-ink font-bold text-lg"
          onClick={() => router.push(`/jobs/${job.uuid}/plates?template=${templateId}`)}
        >
          Data plates
        </button>
      </div>
    </>
  );
}
