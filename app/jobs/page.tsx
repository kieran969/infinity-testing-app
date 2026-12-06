"use client";

import { clearOffline, loadMyJobs, type MyJobsView } from "@/lib/client/site";
import { NOT_LINKED, SHARED_OFFICE } from "@/lib/site/myjobs-rule";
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

type Mine = Job & { start?: string; end?: string; day?: string; today?: boolean; done?: boolean };

const dayLabel = (day: string, today: boolean) =>
  today ? "Today" : new Date(`${day}T12:00:00+08:00`).toLocaleDateString("en-AU", { timeZone: "Australia/Perth", weekday: "long", day: "numeric", month: "short" });
const hm = (t?: string) => (t ? new Date(t.replace(" ", "T") + "+08:00").toLocaleTimeString("en-AU", { timeZone: "Australia/Perth", hour: "numeric", minute: "2-digit" }) : "");

/** My jobs: ONLY what ServiceM8 has scheduled to me, today + upcoming. Never other people's jobs, never past days. */
function MyJobs({ hrefFor, signOut }: { hrefFor: (uuid: string) => string; signOut: () => void }) {
  const [state, setState] = useState<(Omit<MyJobsView, "jobs"> & { jobs: Mine[] }) | null>(null);
  const [tick, setTick] = useState(0);
  // Office logins can look at one staff member's scheduled jobs (remembered on this phone).
  const [forStaff, setForStaff] = useState<string | null>(null);
  useEffect(() => {
    try {
      setForStaff(localStorage.getItem("myjobs-for") || "");
    } catch {
      setForStaff("");
    }
  }, []);
  useEffect(() => {
    if (forStaff === null) return;
    setState(null);
    loadMyJobs(forStaff).then((d) => setState(d as Omit<MyJobsView, "jobs"> & { jobs: Mine[] }));
  }, [tick, forStaff]);
  const pick = (id: string) => {
    try {
      if (id) localStorage.setItem("myjobs-for", id);
      else localStorage.removeItem("myjobs-for");
    } catch {
      /* private mode */
    }
    setForStaff(id);
  };
  const others = (state?.staff || []).filter((x) => !x.self);
  const days = state ? [...new Set(state.jobs.map((j) => j.day || ""))] : [];
  return (
    <section className="mb-6" data-testid="my-jobs">
      <h2 className="text-2xl font-bold">{state?.viewingFor ? `Jobs for ${state.viewingFor.name}` : "My jobs"}</h2>
      <p className="text-xs text-muted" data-testid="my-jobs-rule">
        {state?.viewingFor ? "Office view: scheduled to them in ServiceM8" : "Scheduled to you in ServiceM8"} · today and the next 7 days
      </p>
      {others.length > 0 && (
        <label className="mt-2 flex items-center gap-2 text-sm font-bold" data-testid="my-jobs-for">
          Show jobs for
          <select className="tap flex-1 border-2 border-ink px-2 bg-white" value={forStaff || ""} onChange={(e) => pick(e.target.value)}>
            <option value="">{state?.shared ? "Choose a staff member…" : "Me"}</option>
            {others.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </label>
      )}
      {!state && <p className="mt-2" aria-live="polite">Loading scheduled jobs…</p>}
      {state && !state.linked && state.shared && !state.viewingFor && (
        <div className="mt-2 p-3 border-2 border-ink bg-sun/30" role="status" data-testid="my-jobs-shared-office">
          <p className="font-bold">{SHARED_OFFICE}</p>
          <button type="button" className="mt-2 tap w-full bg-ink text-sun font-bold" data-testid="switch-to-my-pin" onClick={signOut}>
            Sign out and use my own PIN
          </button>
        </div>
      )}
      {state && !state.linked && !(state.shared && !state.viewingFor) && (
        <p className="mt-2 p-3 border-2 border-ink bg-sun/30 font-bold" role="status" data-testid="my-jobs-not-linked">
          {NOT_LINKED}
        </p>
      )}
      {state?.linked && state.error && (
        <div className="mt-2 border-2 border-danger p-3" role="alert" data-testid="my-jobs-error">
          <p className="font-bold text-danger">{state.error}</p>
          <button type="button" className="mt-1 font-bold underline" onClick={() => setTick((t) => t + 1)}>Try again</button>
        </div>
      )}
      {state?.linked && !state.error && state.jobs.length === 0 && (
        <p className="mt-2 font-bold" data-testid="my-jobs-empty">{state.viewingFor ? "Nothing scheduled to them today or in the next 7 days." : "Nothing scheduled to you today or in the next 7 days. Ask the office if that looks wrong."}</p>
      )}
      {state?.offline && state.jobs.length > 0 && <p className="mt-1 text-xs font-bold">No signal: showing your saved list.</p>}
      {days.map((day) => {
        const list = state!.jobs.filter((j) => (j.day || "") === day);
        return (
          <div key={day} className="mt-3" data-testid={`my-jobs-day-${day}`}>
            <h3 className="font-bold text-sm uppercase tracking-wide">{dayLabel(day, !!list[0]?.today)}</h3>
            <ul className="mt-1 space-y-2">
              {list.map((j) => {
                const carried = !!j.start && j.start.slice(0, 10) < day;
                return (
                  <li key={j.uuid}>
                    <Link href={hrefFor(j.uuid)} className={`block border-2 border-ink p-3 ${j.done ? "bg-white opacity-70" : "bg-sun/30"}`} data-testid={`my-job-${j.jobNumber}`}>
                      <span className="flex justify-between gap-2 font-bold">
                        <span>{j.jobNumber}</span>
                        <span className="text-xs">
                          {j.done ? <span className="bg-ok text-white px-2 py-0.5" data-testid={`my-job-done-${j.jobNumber}`}>✓ Done</span> : carried ? "Multi-day, continues" : `${hm(j.start)}–${hm(j.end)}`}
                        </span>
                      </span>
                      <span className="block text-sm">{j.companyName}</span>
                      <span className="block text-xs text-muted">{j.address}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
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
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  // Van links only for staff with a vehicle assigned server-side; office still gets Stock.
  const [vanLinks, setVanLinks] = useState<{ vehicle: boolean; office: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { vehicle?: unknown; role?: string } | null) => m && setVanLinks({ vehicle: !!m.vehicle, office: m.role === "admin" }))
      .catch(() => undefined);
  }, []);
  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    await clearOffline().catch(() => undefined);
    clearStaffCache();
    try {
      localStorage.removeItem("myjobs-for");
    } catch {
      /* private mode */
    }
    router.replace("/");
  }
  const latest = useRef(0);
  const first = useRef(true);

  async function load(query = q) {
    const id = ++latest.current;
    setSearched(true);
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
    // "Find any job" only searches once you type: no default list under My jobs (it used to show every open work order).
    if (first.current) {
      first.current = false;
      return;
    }
    if (!q.trim()) {
      latest.current++;
      setJobs([]);
      setTotal(0);
      setError("");
      setLoading(false);
      setSearched(false);
      setShownFor("");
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
        <MyJobs hrefFor={hrefFor} signOut={signOut} />
        <div className="flex items-center justify-between gap-3 border-t-2 border-ink pt-4" data-testid="find-any-job-section">
          <h1 className="text-xl font-bold" data-testid="find-any-job">🔎 Find any job</h1>
          <button
            type="button"
            className="text-sm font-bold underline"
            onClick={signOut}
          >
            Sign out
          </button>
        </div>
        <p className="text-sm text-muted mt-1" data-testid="find-any-job-note">Searches every ServiceM8 job, not just yours. These are not your scheduled jobs.</p>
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
        {loading && <p className="mt-4" aria-live="polite">{q.trim() ? `Searching for “${q.trim()}”…` : "Loading open work orders…"}</p>}
        {!searched && !loading && (
          <button type="button" className="mt-3 text-sm font-bold underline" data-testid="list-open-work-orders" onClick={() => load("")}>
            Or list all open work orders (everyone&apos;s)
          </button>
        )}
        {!loading && !error && jobs.length > 0 && (
          <p className="mt-3 text-sm text-muted" data-testid="job-search-count">
            {shownFor
              ? total > jobs.length
                ? `Top ${jobs.length} of ${total} jobs matching “${shownFor}”`
                : `${total} job${total === 1 ? "" : "s"} matching “${shownFor}”`
              : `${total} open work order${total === 1 ? "" : "s"} (all staff, not just yours). Search finds any job, including completed ones.`}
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
        {searched && !loading && !error && jobs.length === 0 && (
          <p className="mt-6 font-bold" data-testid="job-search-empty">
            {shownFor ? `No jobs found for “${shownFor}”. Check the job number, work order, client or street name.` : "No open work orders right now. Search to find any job."}
          </p>
        )}
      </main>
    </>
  );
}
