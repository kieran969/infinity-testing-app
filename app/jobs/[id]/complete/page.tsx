"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Header } from "@/components/Header";
import { SignaturePad } from "@/components/site/SignaturePad";
import { JobOutbox } from "@/components/tech/TechTools";
import { kvDel, kvGet, kvSet } from "@/lib/client/db";
import { enqueue, useOutbox } from "@/lib/client/outbox";
import { canUse, useMyOpen, useTechState } from "@/lib/client/tech";
import type { RawPhoto } from "@/lib/client/stock";

/** Complete the job: work-done description (required) and an optional customer signature. Sets the job to Completed in ServiceM8. */
export default function CompletePage() {
  const { id } = useParams<{ id: string }>();
  const { state, error } = useTechState(id);
  const { items, done } = useOutbox(id);
  const open = useMyOpen(state);
  const [workDone, setWorkDone] = useState("");
  const [wantSig, setWantSig] = useState(false);
  const [signer, setSigner] = useState("");
  const [sig, setSig] = useState<RawPhoto | null>(null);
  const [queued, setQueued] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    kvGet<string>(`workdone:${id}`).then((v) => v && setWorkDone(v));
  }, [id]);
  useEffect(() => {
    const t = setTimeout(() => void kvSet(`workdone:${id}`, workDone), 400);
    return () => clearTimeout(t);
  }, [id, workDone]);

  const pendingComplete = items.find((i) => i.kind === "complete");
  const result = done.find((d) => d.kind === "complete" && (!queued || d.clientId === queued));
  const job = state?.job;
  const checkedIn = open.some((o) => o.jobUuid === id);
  const photosWaiting = items.filter((i) => i.kind === "photo").length;
  const ok = workDone.trim().length >= 5 && (!wantSig || (signer.trim() && sig));

  async function submit() {
    setProblem("");
    if (workDone.trim().length < 5) return setProblem("Describe the work done first. The office needs it for the invoice.");
    if (wantSig && (!signer.trim() || !sig)) return setProblem("Add the customer's name and signature, or untick the signature.");
    const item = await enqueue({
      kind: "complete", jobUuid: id, jobNumber: job?.jobNumber || "", label: `Complete job ${job?.jobNumber || ""}`,
      body: { workDone: workDone.trim(), photos: photosWaiting, signature: wantSig && sig ? { name: signer.trim(), mime: sig.mime, base64: sig.base64 } : null },
    });
    setQueued(item.clientId);
    await kvDel(`workdone:${id}`);
  }

  return (
    <>
      <Header back={`/jobs/${id}`} title={`COMPLETE ${job?.jobNumber ? `JOB ${job.jobNumber}` : "JOB"}`} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-28">
        {error && !state && <p className="text-danger font-bold">{error}</p>}
        {state && !canUse(state, "complete") && <p className="p-3 border-2 border-ink bg-sun-tint" data-testid="complete-off">Completing jobs from the app isn&apos;t switched on for this job yet. Complete it in the ServiceM8 app.</p>}
        {job && job.status !== "Work Order" && !queued && <p className="p-3 border-2 border-ink bg-white font-bold" data-testid="complete-status">ServiceM8 shows this job as {job.status}. Only Work Order jobs can be completed from the app.</p>}
        {job && <p className="text-sm">{job.address}</p>}
        <label className="block mt-4 font-bold" htmlFor="workdone">Work done (required)</label>
        <p className="text-xs text-muted">What you did, what's left, anything the office should know for the invoice. Goes into ServiceM8 "Work done".</p>
        <textarea id="workdone" value={workDone} onChange={(e) => setWorkDone(e.target.value)} rows={7} maxLength={6000} className="mt-1 w-full border-2 border-ink p-2 text-base" data-testid="workdone" />
        <label className="mt-4 flex items-center gap-2 font-bold">
          <input type="checkbox" checked={wantSig} onChange={(e) => setWantSig(e.target.checked)} className="w-5 h-5" data-testid="want-sig" /> Customer signature (optional)
        </label>
        {wantSig && (
          <div className="mt-2 space-y-2" data-testid="sig-block">
            <input value={signer} onChange={(e) => setSigner(e.target.value)} placeholder="Customer name" className="w-full border-2 border-ink p-2 text-base" data-testid="sig-name" />
            <SignaturePad onChange={setSig} testId="complete-signature" />
            <p className="text-xs text-muted">Saved as a sign-off PDF on the ServiceM8 job.</p>
          </div>
        )}
        <ul className="mt-4 text-sm space-y-1" data-testid="complete-checks">
          {checkedIn && <li>⏹ You&apos;ll be checked out of this job at the same time.</li>}
          {photosWaiting > 0 && <li>📷 {photosWaiting} photo(s) still uploading; they go first, then the job is completed.</li>}
          <li>✔ The job goes to Completed in ServiceM8 and the office gets a push to invoice it.</li>
        </ul>
        {problem && <p className="mt-3 text-danger font-bold" data-testid="complete-problem">{problem}</p>}
        <JobOutbox jobUuid={id} />
        {result && (
          <p className={`mt-3 p-3 border-2 border-ink font-bold ${result.result.ok === false || result.result.conflict ? "bg-sun-tint" : "bg-ok text-white"}`} data-testid="complete-result">
            {result.result.conflict ? String(result.result.conflict) : `Done. ServiceM8 shows the job as ${String(result.result.status || "Completed")}.`}
          </p>
        )}
        {queued && !result && <p className="mt-3 p-3 border-2 border-ink bg-sun font-bold" data-testid="complete-queued">{pendingComplete?.state === "failed" ? `Couldn't complete: ${pendingComplete.error}` : "Queued. It completes in ServiceM8 as soon as there's signal."}</p>}
        {queued && <Link href={`/jobs/${id}`} className="block mt-3 underline font-bold">Back to the job</Link>}
      </main>
      {!queued && canUse(state, "complete") && job?.status === "Work Order" && (
        <div className="fixed bottom-0 inset-x-0 bg-ink p-3 safe-bottom">
          <button type="button" onClick={submit} disabled={!ok || !!pendingComplete} className="tap w-full max-w-lg mx-auto block bg-ok text-white font-bold text-lg disabled:opacity-50" data-testid="complete-submit">✔ Complete job in ServiceM8</button>
        </div>
      )}
    </>
  );
}
