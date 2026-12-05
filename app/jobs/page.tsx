"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Header } from "@/components/Header";

type Job = { uuid: string; jobNumber: string; status: string; address: string; companyName: string; description: string };

export default function JobsPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("mock");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function load(query = q) {
    setLoading(true);
    const res = await fetch(`/api/jobs?q=${encodeURIComponent(query)}`);
    if (res.status === 401) {
      router.replace("/");
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Could not load jobs.");
      setLoading(false);
      return;
    }
    setJobs(data.jobs || []);
    setMode(data.mode || "mock");
    setError("");
    setLoading(false);
  }

  useEffect(() => {
    load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <Header title="OPEN JOBS" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Pick a job</h1>
          <button
            type="button"
            className="text-sm font-bold underline"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              router.replace("/");
            }}
          >
            Sign out
          </button>
        </div>
        {mode === "mock" && <p className="text-sm text-muted mt-1">Mock ServiceM8. Fictional sample jobs only.</p>}
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            load(q);
          }}
        >
          <input
            data-testid="job-search"
            className="tap flex-1 border-2 border-ink px-3 text-lg"
            placeholder="Job number, client or address"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="tap px-4 bg-sun text-ink font-bold" type="submit">
            Search
          </button>
        </form>
        {error && <p className="mt-4 font-bold text-danger">{error}</p>}
        {loading && <p className="mt-6">Loading jobs…</p>}
        <ul className="mt-4 space-y-3">
          {jobs.map((job) => (
            <li key={job.uuid}>
              <Link href={`/jobs/${job.uuid}`} data-testid={`job-${job.jobNumber}`} className="block bg-surface border-l-8 border-sun shadow-card p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-2xl font-bold">{job.jobNumber}</span>
                  <span className="text-xs font-bold bg-ink text-sun px-2 py-1">{job.status}</span>
                </div>
                <p className="font-bold mt-1">{job.companyName}</p>
                <p className="text-muted">{job.address}</p>
              </Link>
            </li>
          ))}
        </ul>
        {!loading && jobs.length === 0 && <p className="mt-6">No open jobs match that search.</p>}
      </main>
    </>
  );
}
