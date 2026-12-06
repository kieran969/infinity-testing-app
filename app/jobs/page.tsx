"use client";

import { clearOffline } from "@/lib/client/site";
import { useEffect, useRef, useState } from "react";
import { clearStaffCache } from "@/lib/client/staff";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Header } from "@/components/Header";

type Job = {
  uuid: string;
  jobNumber: string;
  status: string;
  address: string;
  companyName: string;
  description: string;
  purchaseOrder?: string;
  active?: boolean;
};

const GO: Record<string, string> = { brief: "Job brief", variation: "Variation", layout: "Panel layout change", stuck: "I'm stuck" };
const FORM: Record<string, string> = { "take5-solar": "Take 5", "take5-pfm": "Take 5 (PFM)", "solar-testing": "Test sheet", "solar-report": "Solar report", "warranty-claim": "Warranty claim", "noc-esc": "NOC / ESC" };

/** Jobs scheduled to me today and this week (ServiceM8), shown above the search. */
function MyJobs({ hrefFor }: { hrefFor: (uuid: string) => string }) {
  const [jobs, setJobs] = useState<(Job & { start?: string })[] | null>(null);
  useEffect(() => {
    fetch("/api/site?op=my-jobs")
      .then((r) => (r.ok ? r.json() : { jobs: [] }))
      .then((d) => setJobs(d.jobs || []))
      .catch(() => setJobs([]));
  }, []);
  if (!jobs?.length) return null;
  return (
    <section className="mb-4" data-testid="my-jobs">
      <h2 className="font-bold">My jobs (scheduled)</h2>
      <ul className="mt-2 space-y-2">
        {jobs.map((j) => (
          <li key={j.uuid}>
            <Link href={hrefFor(j.uuid)} className="block bg-sun/30 border-2 border-ink p-3" data-testid={`my-job-${j.jobNumber}`}>
              <span className="flex justify-between gap-2 font-bold">
                <span>{j.jobNumber}</span>
                <span className="text-xs">{j.start ? new Date(j.start.replace(" ", "T") + "+08:00").toLocaleString("en-AU", { timeZone: "Australia/Perth", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : ""}</span>
              </span>
              <span className="block text-sm">{j.companyName}</span>
              <span className="block text-xs text-muted">{j.address}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function JobsPage() {
  const router = useRouter();
  const [go, setGo] = useState("");
  const [form, setForm] = useState("");
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setGo(GO[p.get("go") || ""] ? String(p.get("go")) : "");
    setForm(FORM[p.get("form") || ""] ? String(p.get("form")) : "");
  }, []);
  const hrefFor = (uuid: string) => `/jobs/${uuid}${go ? `/${go}` : ""}${form ? `?form=${form}` : ""}`;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [shownFor, setShownFor] = useState("");
  const [mode, setMode] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [loading, setLoading] = useState(true);
  // Van links only for staff with a vehicle assigned server-side; office still gets Stock.
  const [vanLinks, setVanLinks] = useState<{ vehicle: boolean; office: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { vehicle?: unknown; role?: string } | null) => m && setVanLinks({ vehicle: !!m.vehicle, office: m.role === "admin" }))
      .catch(() => undefined);
  }, []);
  const latest = useRef(0);
  const first = useRef(true);

  async function load(query = q) {
    const id = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/jobs?q=${encodeURIComponent(query.trim())}`);
      if (res.status === 401) {
        router.replace("/");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (id !== latest.current) return; // a newer search has started
      if (!res.ok) {
        setJobs([]);
        setTotal(0);
        setError(data.error || `Search failed (${res.status}). Check your signal and try again.`);
      } else {
        setJobs(data.jobs || []);
        setTotal(data.total ?? (data.jobs || []).length);
        setWarning(data.warning || "");
        setMode(data.mode || "");
      }
      setShownFor(query.trim());
    } catch {
      if (id !== latest.current) return;
      setJobs([]);
      setTotal(0);
      setError("Could not reach the server. Check your signal and try again.");
      setShownFor(query.trim());
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (first.current) {
      first.current = false;
      load("");
      return;
    }
    const timer = setTimeout(() => load(q), 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <>
      <Header title="JOBS" />
      <nav className="bg-white border-b border-black/10 px-3 py-2 flex gap-2 text-sm font-bold" data-testid="time-nav">
        <Link href="/time" className="flex-1 text-center py-2 bg-sun">⏱ Timesheet</Link>
        <Link href="/time/leave" className="flex-1 text-center py-2 border-2 border-ink">Leave</Link>
        {(vanLinks?.vehicle || vanLinks?.office) && <Link href="/stock" className="flex-1 text-center py-2 border-2 border-ink" data-testid="stock-link">{vanLinks.vehicle ? "My van" : "Stock"}</Link>}
        <Link href="/handbook" className="flex-1 text-center py-2 border-2 border-ink" data-testid="handbook-link">Handbook</Link>
        <Link href="/admin" className="flex-1 text-center py-2 border-2 border-ink">Office</Link>
      </nav>
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        {(go || form) && (
          <p className="mb-3 bg-ink text-sun font-bold p-3" data-testid="pick-for">
            Pick the job for: {GO[go] || FORM[form]}
          </p>
        )}
        {!go && !form && vanLinks?.vehicle && <Link href="/stock/used" className="mb-4 tap grid place-items-center bg-ink text-sun font-bold text-xl min-h-14 border-2 border-ink" data-testid="used-stock-button">➖ Used stock (mark it off)</Link>}
        <MyJobs hrefFor={hrefFor} />
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Pick a job</h1>
          <button
            type="button"
            className="text-sm font-bold underline"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              await clearOffline().catch(() => undefined);
              clearStaffCache();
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
            className="tap min-w-0 flex-1 border-2 border-ink px-3 text-lg"
            placeholder="Job no., work order, client or address"
            type="search"
            inputMode="search"
            autoComplete="off"
            enterKeyHint="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="tap px-4 bg-sun text-ink font-bold" type="submit">
            Search
          </button>
        </form>
        {error && (
          <div className="mt-4 border-2 border-danger p-3" role="alert" data-testid="job-search-error">
            <p className="font-bold text-danger">{error}</p>
            <button type="button" className="mt-2 font-bold underline" onClick={() => load(q)}>
              Try again
            </button>
          </div>
        )}
        {warning && !error && <p className="mt-3 text-sm font-bold">{warning}</p>}
        {loading && <p className="mt-4" aria-live="polite">{q.trim() ? `Searching for “${q.trim()}”…` : "Loading jobs…"}</p>}
        {!loading && !error && jobs.length > 0 && (
          <p className="mt-3 text-sm text-muted" data-testid="job-search-count">
            {shownFor
              ? total > jobs.length
                ? `Top ${jobs.length} of ${total} jobs matching “${shownFor}”`
                : `${total} job${total === 1 ? "" : "s"} matching “${shownFor}”`
              : `${total} open work order${total === 1 ? "" : "s"}. Search finds any job, including completed ones.`}
          </p>
        )}
        <ul className="mt-4 space-y-3">
          {jobs.map((job) => (
            <li key={job.uuid}>
              <Link href={hrefFor(job.uuid)} data-testid={`job-${job.jobNumber}`} className="block bg-surface border-l-8 border-sun shadow-card p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-2xl font-bold">{job.jobNumber}</span>
                  <span className="text-xs font-bold bg-ink text-sun px-2 py-1">{job.status}</span>
                </div>
                {job.purchaseOrder && (
                  <p className="mt-1 text-sm font-bold" data-testid="job-po">
                    WO/PO: <span className="font-mono">{job.purchaseOrder}</span>
                  </p>
                )}
                <p className="font-bold mt-1">{job.companyName}</p>
                <p className="text-muted">{job.address}</p>
                {job.active === false && <p className="mt-1 text-xs font-bold text-danger">Deleted in ServiceM8</p>}
              </Link>
            </li>
          ))}
        </ul>
        {!loading && !error && jobs.length === 0 && (
          <p className="mt-6 font-bold" data-testid="job-search-empty">
            {shownFor ? `No jobs found for “${shownFor}”. Check the job number, work order, client or street name.` : "No open work orders right now. Search to find any job."}
          </p>
        )}
      </main>
    </>
  );
}
