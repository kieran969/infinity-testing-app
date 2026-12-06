"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Header } from "@/components/Header";
import { kvGet, kvSet } from "@/lib/client/db";
import { pendingKeyFor } from "@/lib/forms/runtime";

type Result = {
  filename?: string;
  formName?: string;
  attachmentUuid?: string;
  noteUuid?: string;
  pdfBase64?: string;
  mode?: string;
  error?: string;
  files?: string[];
  escPdfBase64?: string;
  packJson?: unknown;
};

export default function DonePage() {
  return (
    <Suspense fallback={<main className="p-4">Loading…</main>}>
      <DoneInner />
    </Suspense>
  );
}

function DoneInner() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const queued = search.get("queued") === "1";
  const pendingKey = pendingKeyFor(params.id, search.get("t") || undefined);
  const [result, setResult] = useState<Result | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    kvGet<Result>("last-result").then((saved) => setResult(saved || null));
  }, []);

  const pdfUrl = result?.pdfBase64 ? `data:application/pdf;base64,${result.pdfBase64}` : result?.filename ? `/api/files/${result.filename}` : "";

  async function retry() {
    setRetrying(true);
    setError("");
    const body = await kvGet(pendingKey);
    if (!body) {
      setError("Nothing is waiting to upload.");
      setRetrying(false);
      return;
    }
    try {
      const res = await fetch(`/api/jobs/${params.id}/finalise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      await kvSet("last-result", data);
      await kvSet(pendingKey, null);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setRetrying(false);
    }
  }

  return (
    <>
      <Header back="/jobs" title="SAVED" />
      <main className="px-4 py-6 max-w-lg mx-auto" data-testid="done">
        <div className="h-2 bg-sun w-24" />
        {queued && !result?.filename ? (
          <>
            <h1 className="text-3xl font-bold mt-4">Queued on this phone</h1>
            <p className="mt-3">The PDF and the job note will upload to ServiceM8 when you are back online. You do not need to send them again.</p>
          </>
        ) : (
          <>
            <h1 className="text-3xl font-bold mt-4">On the job</h1>
            <p className="mt-3">The {result?.formName || "certificate"} PDF{result?.files && result.files.length > 1 ? "s were" : " was"} generated and uploaded, and the diary note was posted, in the same save.</p>
            {result?.filename && (
              <p className="mt-4 font-bold" data-testid="saved-filename">
                {result.filename}
              </p>
            )}
            {result?.files && result.files.length > 1 && (
              <div className="mt-4 border-l-4 border-danger bg-white p-3" data-testid="noc-not-lodged">
                <p className="font-bold text-danger">Prepared, NOT lodged with eNotice.</p>
                <ul className="mt-2 text-sm list-disc pl-5">
                  {result.files.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
                <p className="mt-2 text-sm">
                  Diary note: “NOC/ESC prepared, NOT yet lodged”. The Nominee lodges the NOC in eNotice within 3 working days of completion, then the ESC within 28 days.
                </p>
              </div>
            )}
            {result?.mode === "mock" && <p className="text-sm text-muted mt-1">Mock upload. Nothing was sent to a live ServiceM8 account.</p>}
          </>
        )}
        {pdfUrl && (
          <a className="tap mt-6 inline-flex items-center px-4 bg-sun text-ink font-bold" href={pdfUrl} target="_blank" rel="noopener noreferrer">
            {result?.escPdfBase64 ? "Open the lodgement pack" : "Open the PDF"}
          </a>
        )}
        {result?.escPdfBase64 && (
          <a className="tap mt-3 ml-0 inline-flex items-center px-4 border-2 border-ink font-bold" href={`data:application/pdf;base64,${result.escPdfBase64}`} target="_blank" rel="noopener noreferrer" data-testid="open-esc">
            Open the ESC draft
          </a>
        )}
        {result?.packJson != null && (
          <a
            className="tap mt-3 inline-flex items-center px-4 border-2 border-ink font-bold"
            href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(result.packJson, null, 2))}`}
            download={(result.filename || "enotice-pack.pdf").replace(/\.pdf$/, ".json")}
            data-testid="open-json"
          >
            eNotice JSON
          </a>
        )}
        {(queued || error) && (
          <button type="button" className="tap mt-4 block w-full bg-ink text-sun font-bold" onClick={retry} disabled={retrying}>
            {retrying ? "Retrying…" : "Retry upload"}
          </button>
        )}
        {error && <p className="mt-3 font-bold text-danger">{error}</p>}
        <Link href={`/jobs/${params.id}`} className="tap mt-6 flex items-center justify-center border-2 border-ink font-bold" data-testid="another-form">
          Another form for this job
        </Link>
        <Link href="/jobs" className="inline-block mt-8 font-bold underline">
          Back to jobs
        </Link>
      </main>
    </>
  );
}
