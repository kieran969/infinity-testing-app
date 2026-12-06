"use client";

import { useEffect, useState } from "react";
import { fieldSettings, loadContent } from "@/lib/client/site";
import { dialNumbers, parseGuides, supportHours, type Guides, type SupportContact } from "@/lib/site/guides";
import type { FieldSettings } from "@/lib/site/types";

/** Guides content (support contacts, fault codes, commissioning, stop-work) parsed on the phone; cached for offline. */
export function useContent(): { g: Guides | null; settings: FieldSettings | null } {
  const [state, setState] = useState<{ g: Guides | null; settings: FieldSettings | null }>({ g: null, settings: null });
  useEffect(() => {
    loadContent()
      .then(async (f) => setState({ g: parseGuides(f), settings: await fieldSettings() }))
      .catch(() => setState({ g: parseGuides([]), settings: null }));
  }, []);
  return state;
}
export function useGuides(): Guides | null {
  return useContent().g;
}

/** Support contact for a brand. Verified (shown) contacts first; unverified only when asked. */
export function findSupport(g: Guides | null, brand: string, includeUnverified = false): SupportContact | null {
  const b = brand.toLowerCase().trim().split(/\s+/)[0];
  if (!g || !b || b.length < 2) return null;
  const list = g.support.filter((c) => c.show !== false || includeUnverified);
  return list.find((c) => c.brand.toLowerCase().split(/[\s(/]+/)[0] === b) || list.find((c) => c.brand.toLowerCase().includes(b)) || null;
}

/** Find the brand named in some text (job description, conversation). */
export function supportIn(g: Guides | null, text: string): SupportContact | null {
  if (!g) return null;
  const hay = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return g.support.filter((c) => c.show !== false).find((c) => {
    const first = c.brand.toLowerCase().split(/[\s(/]+/)[0].replace(/[^a-z0-9]/g, "");
    return first.length > 2 && hay.includes(` ${first} `);
  }) || null;
}

export function SupportCard({ c, compact = false }: { c: SupportContact; compact?: boolean }) {
  const h = supportHours(c);
  const nums = /^check$/i.test(c.phone) ? [] : dialNumbers(c.phone);
  const verified = c.show !== false;
  return (
    <div className={`border-2 ${verified ? "border-ink bg-white" : "border-dashed border-ink bg-surface"} ${compact ? "p-2" : "p-3"}`} data-testid="support-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold">
            {c.brand}
            {!verified && <span className="ml-2 text-[11px] bg-sun border border-ink px-1 align-middle" data-testid="support-check" title="Not verified yet: confirm the number before relying on it">check</span>}
          </p>
          {(h.perth || h.raw) && (
            <p className="text-xs">
              {h.perth && <b>{h.sure ? "" : "Perth time? "}{h.perth}</b>}
              {h.raw && <span className="text-muted"> {h.perth ? `(as published: ${h.raw})` : h.raw}</span>}
            </p>
          )}
          {!h.perth && !h.raw && <p className="text-xs text-muted">Hours not published</p>}
        </div>
        {verified && nums[0] && (
          <a href={nums[0].tel} className="tap shrink-0 px-3 grid place-items-center bg-ok text-white font-bold border-2 border-ink text-sm" data-testid="support-call">📞 Call</a>
        )}
      </div>
      {nums.length > 0 && (
        <p className="text-sm mt-1">
          {nums.map((n, i) => (
            <span key={n.tel}>
              {i > 0 && " · "}
              {verified ? <a className="underline font-bold" href={n.tel}>{n.display}</a> : <span>{n.display}</span>}
            </span>
          ))}
          {c.phone.replace(/\+?\(?\d[\d\s()-]{6,}\d/g, "").replace(/^[\s/;,()=-]+|[\s/;,(=-]+$/g, "").trim() && <span className="text-xs text-muted"> {c.phone.replace(/\+?\(?\d[\d\s()-]{6,}\d/g, "").replace(/^[\s/;,()=-]+|[\s/;,(=-]+$/g, "").trim()}</span>}
        </p>
      )}
      {!verified && <p className="text-xs mt-1">Not verified: check on the manufacturer's site before calling.</p>}
      {!compact && (
        <div className="text-xs mt-1 space-y-0.5">
          {c.email && !/^check$/i.test(c.email) && <p>✉ <a className="underline" href={`mailto:${c.email}`}>{c.email}</a></p>}
          {c.portal && !/^check$/i.test(c.portal) && <p>🌐 {/^https?:/.test(c.portal) ? <a className="underline break-all" href={c.portal} target="_blank" rel="noreferrer">{c.portal.replace(/^https?:\/\//, "")}</a> : c.portal}</p>}
          {c.notes && <p className="text-muted">{c.notes}</p>}
          {c.source && /^https?:/.test(c.source) && <p className="text-muted">Source: <a className="underline break-all" href={c.source} target="_blank" rel="noreferrer">{c.source.replace(/^https?:\/\//, "").slice(0, 60)}</a></p>}
        </div>
      )}
    </div>
  );
}

export function NoContent({ what }: { what: string }) {
  return (
    <p className="mt-3 bg-surface border-2 border-dashed border-ink p-3 text-sm" data-testid="no-content">
      {what} aren't loaded yet. Once the office uploads them they'll appear here and work offline.
    </p>
  );
}

export function Sources({ list }: { list?: { title: string; url: string }[] }) {
  if (!list?.length) return null;
  return (
    <ul className="mt-1 text-[11px] text-muted list-disc pl-4">
      {list.map((l) => <li key={l.url}><a className="underline break-all" href={l.url} target="_blank" rel="noreferrer">{l.title}</a></li>)}
    </ul>
  );
}
