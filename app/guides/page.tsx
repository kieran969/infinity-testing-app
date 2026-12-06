"use client";

import Link from "next/link";
import { useState } from "react";
import { Header } from "@/components/Header";
import { Md } from "@/components/site/Md";
import { useGuides } from "@/components/site/guides-ui";
import { searchGuides } from "@/lib/site/guides";

/** Guides hub: fault finder, commissioning, stop-work, brand support. Searches on the phone (works offline). */
export default function GuidesPage() {
  const g = useGuides();
  const [q, setQ] = useState("");
  const hits = g && q.trim().length > 1 ? searchGuides(g, q, 15) : [];
  const tiles = [
    { href: "/guides/fault", icon: "📷", label: "Photo fault finder", sub: g ? `${g.faults.length} codes saved` : "" },
    { href: "/guides/models", icon: "📘", label: "Models & manuals", sub: g ? `${g.models.length} models we buy` : "" },
    { href: "/guides/stop-work", icon: "⛔", label: "Stop-work guides", sub: g ? `${g.trees.length + g.guides.filter((x) => x.kind === "stop-work").length} guides` : "" },
    { href: "/guides/commissioning", icon: "⚙️", label: "Commissioning", sub: g ? `${g.guides.filter((x) => x.kind === "commissioning").length} brands` : "" },
    { href: "/guides/support", icon: "📞", label: "Brand support", sub: g ? `${g.support.length} brands` : "" },
  ];
  const link = (ref: string) => {
    const [type, id] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
    if (type === "fault") return `/guides/fault?f=${id}`;
    if (type === "tree") return `/guides/stop-work?t=${encodeURIComponent(id)}`;
    if (type === "support") return "/guides/support";
    if (type === "model") return `/guides/models?m=${id}`;
    return id.startsWith("commissioning") ? `/guides/commissioning?g=${encodeURIComponent(id)}` : `/guides/stop-work?g=${encodeURIComponent(id)}`;
  };
  return (
    <>
      <Header back="/home" title="FAULT FINDER & GUIDES" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        <input className="tap w-full border-2 border-ink px-3 text-lg" placeholder="Search codes and guides, e.g. GoodWe F23, isolation fault" value={q} onChange={(e) => setQ(e.target.value)} data-testid="guides-q" />
        {q.trim().length > 1 && (
          <ul className="mt-3 space-y-2" data-testid="guides-hits">
            {hits.map((h) => (
              <li key={h.ref}>
                <Link href={link(h.ref)} className="block border-2 border-ink bg-white p-2">
                  <span className="text-[11px] font-bold uppercase text-muted">{h.type}</span>
                  <span className="block font-bold">{h.title}</span>
                  <span className="block text-xs">{h.snippet.slice(0, 140)}</span>
                </Link>
              </li>
            ))}
            {!hits.length && <li className="text-sm">No saved guide matches. With signal, ask the AI from a job: <Link href="/jobs?go=stuck" className="underline font-bold">I'm stuck</Link>.</li>}
          </ul>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3">
          {tiles.map((t) => (
            <Link key={t.href} href={t.href} className="aspect-square border-2 border-ink bg-white p-3 flex flex-col justify-between shadow-[4px_4px_0_#000]">
              <span className="text-4xl">{t.icon}</span>
              <span>
                <span className="block font-bold leading-tight">{t.label}</span>
                <span className="block text-xs text-muted">{t.sub}</span>
              </span>
            </Link>
          ))}
        </div>
        <Link href="/jobs?go=stuck" className="mt-4 block tap bg-ink text-sun font-bold text-center p-3">🆘 I'm stuck: ask the AI about a job</Link>
        <div className="mt-4 text-xs text-muted"><Md text="Safety first: **isolate and prove dead** before any hands-on check. Never bypass or defeat protection. If in doubt, stop work and call the office." /></div>
      </main>
    </>
  );
}
