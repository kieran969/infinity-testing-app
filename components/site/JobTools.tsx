"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { StuckThread, Variation } from "@/lib/site/types";

type Job = { uuid: string; jobNumber: string; address: string; companyName: string };

/** On the job screen: the on-site tools and anything waiting (customer approval, office answers). */
export function JobTools({ job }: { job: Job }) {
  const [vars, setVars] = useState<Variation[]>([]);
  const [threads, setThreads] = useState<StuckThread[]>([]);
  useEffect(() => {
    fetch(`/api/site?op=job&job=${encodeURIComponent(job.uuid)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setVars(d.variations || []);
        setThreads(d.threads || []);
      })
      .catch(() => undefined);
  }, [job.uuid]);
  const awaiting = vars.filter((v) => v.status === "awaiting");
  const replies = threads.filter((t) => t.status === "answered");
  const tile = (href: string, icon: string, label: string, id: string, tone = "bg-white") => (
    <Link href={href} data-testid={`jt-${id}`} className={`tap border-2 border-ink ${tone} p-2 flex items-center gap-2 font-bold`}>
      <span className="text-2xl" aria-hidden>{icon}</span>
      <span className="leading-tight">{label}</span>
    </Link>
  );
  return (
    <section className="mt-3" data-testid="job-tools">
      {awaiting.map((v) => (
        <Link key={v.id} href={`/jobs/${job.uuid}/${v.kind === "layout" ? "layout" : "variation"}?id=${v.id}`} className="block mb-2 bg-sun border-2 border-ink p-3 font-bold" data-testid="awaiting-approval">
          ✍ Awaiting customer approval: {v.kind === "layout" ? "panel layout change" : `variation (${v.lines.length} item${v.lines.length === 1 ? "" : "s"})`}
        </Link>
      ))}
      {replies.map((t) => (
        <Link key={t.id} href={`/jobs/${job.uuid}/stuck?t=${t.id}`} className="block mb-2 bg-ok text-white border-2 border-ink p-3 font-bold" data-testid="stuck-reply">
          💬 The office answered your question
        </Link>
      ))}
      <div className="grid grid-cols-2 gap-2">
        {tile(`/jobs/${job.uuid}/brief`, "📋", "Full job brief", "brief", "bg-sun")}
        {tile(`/jobs/${job.uuid}/stuck`, "🆘", "I'm stuck", "stuck", "bg-ink text-white")}
        {tile(`/jobs/${job.uuid}/variation`, "➕", "Variation", "variation")}
        {tile(`/jobs/${job.uuid}/layout`, "▦", "Panel layout change", "layout")}
        {tile(`/guides/fault?job=${job.uuid}`, "🔎", "Fault finder", "fault")}
        {tile(`/stock/find`, "📦", "Find a part", "find")}
      </div>
      {vars.filter((v) => v.status === "signed").length > 0 && (
        <p className="mt-2 text-xs text-muted">
          Signed on this job: {vars.filter((v) => v.status === "signed").map((v) => `${v.kind === "layout" ? "layout change" : "variation"} (${v.signerName})`).join(", ")}
        </p>
      )}
    </section>
  );
}
