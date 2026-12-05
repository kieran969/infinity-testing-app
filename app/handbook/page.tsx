"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Header } from "@/components/Header";
import { api } from "@/lib/client/fetch";

type Page = { slug: string; title: string; adminOnly: boolean; summary: string; updatedAt: string };
type Hit = { slug: string; title: string; heading: string; anchor: string; snippet: string; adminOnly: boolean };

/** Handbook home: every section, a search box and the full PDF. Content comes from the server (never in the app bundle or git). */
export default function HandbookPage() {
  const [pages, setPages] = useState<Page[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    api<{ pages: Page[] }>("/api/handbook").then((r) => (r.ok ? setPages(r.data.pages) : setError(r.data.error || "Could not load the handbook.")));
  }, []);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!q.trim()) return setHits(null);
    timer.current = setTimeout(() => {
      api<{ hits: Hit[] }>(`/api/handbook/search?q=${encodeURIComponent(q)}`).then((r) => r.ok && setHits(r.data.hits));
    }, 250);
  }, [q]);

  return (
    <>
      <Header title="HANDBOOK" back="/jobs" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-24">
        <h1 className="text-2xl font-bold">Staff handbook</h1>
        <p className="text-sm text-muted">How we do things: steps, deadlines and who to ask. You can also ask the AI button.</p>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search, e.g. lodge a NOC, discount, warranty"
          className="mt-3 w-full border-2 border-ink p-3 text-base"
          data-testid="handbook-search"
          aria-label="Search the handbook"
        />
        {hits && (
          <ul className="mt-3 space-y-2" data-testid="handbook-hits">
            {!hits.length && <li className="text-sm">Nothing found. Try other words, or ask the office.</li>}
            {hits.map((h) => (
              <li key={`${h.slug}#${h.anchor}`}>
                <Link href={`/handbook/${h.slug}#${h.anchor}`} className="block bg-white border-2 border-ink p-3">
                  <div className="text-xs font-bold text-muted">{h.title}</div>
                  <div className="font-bold">{h.heading}</div>
                  <div className="text-sm mt-1 line-clamp-3">{h.snippet}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="mt-3 border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {pages && !pages.length && <p className="mt-4">The handbook has not been uploaded yet.</p>}
        {!hits && pages && pages.length > 0 && (
          <>
            <a href="/api/handbook/pdf" className="mt-3 tap grid place-items-center bg-sun font-bold" data-testid="handbook-pdf">⬇ Download PDF (whole handbook)</a>
            <ul className="mt-3 space-y-2" data-testid="handbook-list">
              {pages.map((p, i) => (
                <li key={p.slug}>
                  <Link href={`/handbook/${p.slug}`} className="block bg-white border-2 border-ink p-3">
                    <div className="flex gap-2 items-start">
                      <span className="font-bold text-muted w-6 shrink-0">{i + 1}</span>
                      <div className="min-w-0">
                        <div className="font-bold leading-tight">
                          {p.title}
                          {p.adminOnly && <span className="ml-2 bg-ink text-white text-xs px-1 align-middle">OFFICE ONLY</span>}
                        </div>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </>
  );
}
