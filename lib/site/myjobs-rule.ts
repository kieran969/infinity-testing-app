/** Shared by server and client: bump when the "My jobs" rule changes so cached / offline copies from an older rule are dropped. */
export const MY_JOBS_RULE = "scheduled-v2";
export const NOT_LINKED = "You're not linked to a ServiceM8 staff member, ask the office.";
export const SHARED_OFFICE = "You're signed in with the shared office login. Sign in with your own PIN to see your jobs.";

export type MyJobsPayload = {
  rule?: string;
  linked?: boolean;
  from?: string;
  to?: string;
  error?: string;
  shared?: boolean;
  viewingFor?: { id: string; name: string };
  staff?: { id: string; name: string; self?: boolean }[];
  jobs?: { uuid: string; jobNumber: string; address: string; companyName?: string; status?: string; start?: string; end?: string; day?: string; today?: boolean; done?: boolean }[];
};

/** Today in Perth, YYYY-MM-DD. */
export function perthToday(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Validate a (possibly cached) my-jobs payload: wrong/old rule → null; past-dated jobs dropped; "today" re-derived. */
export function freshMyJobs(d: MyJobsPayload | null | undefined, now = new Date()): (MyJobsPayload & { jobs: NonNullable<MyJobsPayload["jobs"]> }) | null {
  if (!d || d.rule !== MY_JOBS_RULE) return null;
  const today = perthToday(now);
  const jobs = (d.jobs || [])
    .filter((j) => (j.day || "") >= today)
    .map((j) => ({ ...j, today: j.day === today }));
  return { ...d, jobs };
}
