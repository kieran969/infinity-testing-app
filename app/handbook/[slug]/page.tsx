"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { Markdown } from "@/components/Markdown";
import { api } from "@/lib/client/fetch";

type Page = { slug: string; title: string; md: string; adminOnly: boolean; updatedAt?: string };

export default function HandbookSectionPage() {
  const { slug } = useParams<{ slug: string }>();
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ page: Page }>(`/api/handbook/${encodeURIComponent(slug)}`).then((r) => {
      if (!r.ok) return setError(r.status === 404 ? "That section is not in the handbook." : r.data.error || "Could not load.");
      setPage(r.data.page);
      // Jump to #anchor once the content is on screen.
      setTimeout(() => {
        const id = decodeURIComponent(window.location.hash.slice(1));
        if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
      }, 50);
    });
  }, [slug]);
  return (
    <>
      <Header title="HANDBOOK" back="/handbook" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-24 break-words" data-testid="handbook-page">
        {error && <p className="border-2 border-danger bg-red-50 text-danger font-bold p-3">{error}</p>}
        {!page && !error && <p>Loading…</p>}
        {page && (
          <>
            {page.adminOnly && <p className="mb-2 bg-ink text-white font-bold px-2 py-1 text-sm">OFFICE ONLY</p>}
            <Markdown md={page.md} />
            <Link href="/handbook" className="mt-6 tap grid place-items-center border-2 border-ink bg-white font-bold">All sections</Link>
          </>
        )}
      </main>
    </>
  );
}
