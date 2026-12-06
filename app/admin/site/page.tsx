"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { btn, btnSun, card, Err, money, Ok } from "@/components/stock/Office";
import { api, postJson } from "@/lib/client/fetch";
import type { SiteSettings, StuckThread, VarItem, Variation, WritebackResult } from "@/lib/site/types";

type Overview = { settings: SiteSettings; items: VarItem[]; threads: StuckThread[]; variations: Variation[]; outbox: (WritebackResult & { jobNumber?: string; kind?: string })[]; content: { name: string; updatedAt: string; bytes: number }[] };
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Perth", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Office: job-site tools. Variation price list, I'm stuck inbox, approvals, write-back setting and log, field settings, guides content. */
export default function AdminSitePage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState<"stuck" | "prices" | "approvals" | "settings" | "log" | "content">("stuck");
  const load = useCallback(async () => {
    const r = await api<Overview>("/api/admin/site?op=overview");
    if (r.ok) setData(r.data);
    else setError(r.status === 403 ? "Job-site tools admin needs an admin PIN." : r.data.error || "Could not load.");
  }, []);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t) setTab(t as typeof tab);
    load();
  }, [load]);
  const post = async (op: string, body: Record<string, unknown>, ok: string) => {
    setError("");
    setMsg("");
    const r = await postJson("/api/admin/site", { op, ...body });
    if (!r.ok) return setError(r.data.error || Object.values((r.data as { issues?: Record<string, string> }).issues || {})[0] || "Could not save."), false;
    setMsg(ok);
    await load();
    return true;
  };

  const open = data?.threads.filter((t) => t.status === "open") || [];
  const faq = data?.threads.filter((t) => t.faqSuggested && !t.handbook) || [];
  const unpriced = data?.items.filter((i) => i.active && i.price == null).length || 0;
  const tabs: [typeof tab, string][] = [
    ["stuck", `I'm stuck${open.length ? ` (${open.length})` : ""}`],
    ["prices", `Variation prices${unpriced ? ` (${unpriced} to set)` : ""}`],
    ["approvals", "Variations & layouts"],
    ["settings", "Settings"],
    ["log", "ServiceM8 write-back log"],
    ["content", "Guides content"],
  ];
  return (
    <>
      <Header title="OFFICE · JOB-SITE TOOLS" back="/admin" />
      <nav className="bg-white border-b-2 border-ink overflow-x-auto">
        <div className="flex gap-1 px-2 py-2 w-max">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={`px-3 py-1.5 text-sm font-bold border-2 border-ink whitespace-nowrap ${tab === k ? "bg-ink text-sun" : "bg-white"}`} data-testid={`site-tab-${k}`}>{label}</button>
          ))}
        </div>
      </nav>
      <main className="px-3 py-4 mx-auto pb-24 max-w-3xl">
        <Err msg={error} />
        <Ok msg={msg} />
        {data && !data.settings.liveWriteback && (
          <p className="mb-3 border-2 border-ink bg-sun/50 p-2 text-sm" data-testid="dry-run-banner"><b>ServiceM8 write-back is OFF (dry run).</b> Variations, layout approvals and I'm stuck notes are prepared and logged but not sent. Turn it on under Settings once you've picked a test job.</p>
        )}
        {data && tab === "stuck" && (
          <section className="space-y-2" data-testid="stuck-inbox">
            {faq.length > 0 && <p className="text-sm font-bold">{faq.length} fix(es) suggested for the handbook FAQ.</p>}
            {data.threads.length === 0 && <p className="text-muted">No questions yet.</p>}
            {data.threads.map((t) => (
              <Link key={t.id} href={`/admin/site/stuck/${t.id}`} className={`${card} block ${t.status === "open" ? "border-danger" : ""}`}>
                <span className="flex justify-between text-xs font-bold">
                  <span>Job {t.jobNumber} · {t.staffName}</span>
                  <span className={t.status === "open" ? "text-danger" : ""}>{t.status === "open" ? "NEEDS AN ANSWER" : t.status === "answered" ? "Answered" : t.status === "ai" ? "With the AI" : `Closed${t.outcome ? ` · ${t.outcome}` : ""}`}{t.faqSuggested && !t.handbook ? " · FAQ?" : ""}{t.handbook ? " · in handbook" : ""}</span>
                </span>
                <span className="block text-sm mt-1">{(t.messages[0]?.text || t.messages[0]?.transcript || "Photos").slice(0, 160)}</span>
                <span className="block text-xs text-muted">{when(t.updatedAt)} · {t.messages.length} messages</span>
              </Link>
            ))}
          </section>
        )}
        {data && tab === "prices" && <Prices items={data.items} save={(i) => post("var-item", i, "Saved.")} />}
        {data && tab === "approvals" && (
          <section className="space-y-2">
            {data.variations.length === 0 && <p className="text-muted">None yet.</p>}
            {data.variations.map((v) => (
              <div key={v.id} className={card}>
                <p className="flex justify-between text-sm font-bold">
                  <span>{v.kind === "layout" ? "Layout change" : "Variation"} · job {v.jobNumber}</span>
                  <span className={v.status === "awaiting" ? "text-danger" : v.status === "signed" ? "text-ok" : ""}>{v.status === "awaiting" ? "Awaiting customer" : v.status}</span>
                </p>
                <p className="text-xs text-muted">{v.address} · by {v.createdByName} · {when(v.createdAt)}{v.signedAt ? ` · signed by ${v.signerName} (${v.signedVia}) ${when(v.signedAt)}` : ""}</p>
                {v.kind === "variation" && <p className="text-sm mt-1">{v.lines.map((l) => `${l.qty} × ${l.name}${l.price == null ? " (no price)" : ` ${money(l.price)}`}`).join("; ")}</p>}
                {v.layout && <p className="text-sm mt-1">{v.layout.reasons.join(", ")} · {v.layout.productionImpact}</p>}
                <p className="text-xs mt-1">
                  <a className="underline" href={`/api/site/variation/${v.id}/pdf`} target="_blank" rel="noreferrer">PDF</a>
                  {v.writeback && <span className="ml-2">ServiceM8: {v.writeback.mode}{v.writeback.ok ? "" : " (failed)"}</span>}
                </p>
              </div>
            ))}
          </section>
        )}
        {data && tab === "settings" && <Settings s={data.settings} save={(b) => post("settings", b, "Settings saved.")} />}
        {data && tab === "log" && (
          <section className="space-y-2" data-testid="outbox">
            <p className="text-sm">Everything the app would write (dry run) or wrote (live) onto ServiceM8 jobs.</p>
            {data.outbox.map((o) => (
              <details key={o.id} className={card}>
                <summary className="text-sm"><b>{o.mode.toUpperCase()}</b> · job {o.plan.jobNumber} · {when(o.at)} · {o.ok ? "ok" : `failed: ${o.error}`}</summary>
                <pre className="mt-2 text-xs whitespace-pre-wrap">{o.plan.note}</pre>
                {o.plan.attachments.length > 0 && <p className="text-xs mt-1">Attachments: {o.plan.attachments.map((a) => `${a.name} (${Math.round(a.bytes / 1024)} KB)`).join(", ")}</p>}
                {o.plan.lineItems.length > 0 && <p className="text-xs">Line items: {o.plan.lineItems.map((l) => `${l.qty} × ${l.name} ${money(l.price)}`).join(", ")}</p>}
              </details>
            ))}
            {data.outbox.length === 0 && <p className="text-muted">Nothing yet.</p>}
          </section>
        )}
        {data && tab === "content" && (
          <section className={card} data-testid="content-list">
            <p className="text-sm">Fault codes, brand support, commissioning and stop-work guides (uploaded from the content pack; phones cache them for offline).</p>
            <ul className="mt-2 text-sm">{data.content.map((c) => <li key={c.name}>{c.name} · {Math.round(c.bytes / 1024)} KB · {when(c.updatedAt)}</li>)}</ul>
            {data.content.length === 0 && <p className="text-muted mt-2">No content uploaded.</p>}
            <Link href="/guides" className="underline text-sm mt-2 inline-block">Open the guides as a tech sees them</Link>
          </section>
        )}
      </main>
    </>
  );
}

function Prices({ items, save }: { items: VarItem[]; save: (i: Partial<VarItem>) => Promise<boolean | void> }) {
  const [edit, setEdit] = useState<Record<string, { price: string; name: string; unit: string }>>({});
  const [add, setAdd] = useState({ name: "", unit: "each", price: "" });
  return (
    <section className="space-y-2" data-testid="var-prices">
      <p className="text-sm">Prices are ex GST and stay on the server (never in the app code). Items with no price show "price to be confirmed" to the customer.</p>
      {items.map((i) => {
        const e = edit[i.id] || { price: i.price == null ? "" : String(i.price), name: i.name, unit: i.unit };
        return (
          <div key={i.id} className={`${card} grid grid-cols-[1fr_5rem_6rem_auto] gap-2 items-center ${i.active ? "" : "opacity-50"}`}>
            <input className="border-2 border-ink p-1 text-sm" value={e.name} onChange={(x) => setEdit({ ...edit, [i.id]: { ...e, name: x.target.value } })} />
            <input className="border-2 border-ink p-1 text-sm" value={e.unit} onChange={(x) => setEdit({ ...edit, [i.id]: { ...e, unit: x.target.value } })} />
            <div>
              <input className="border-2 border-ink p-1 text-sm w-full" inputMode="decimal" placeholder="set price" value={e.price} onChange={(x) => setEdit({ ...edit, [i.id]: { ...e, price: x.target.value } })} />
              {i.price == null && <span className="text-[10px] font-bold text-danger">SET PRICE</span>}
            </div>
            <div className="flex gap-1">
              <button type="button" className={btnSun} onClick={() => save({ ...i, name: e.name, unit: e.unit, price: e.price === "" ? null : Number(e.price) })}>Save</button>
              <button type="button" className={btn} onClick={() => save({ ...i, active: !i.active })}>{i.active ? "Hide" : "Show"}</button>
            </div>
          </div>
        );
      })}
      <div className={`${card} grid grid-cols-[1fr_5rem_6rem_auto] gap-2`}>
        <input className="border-2 border-ink p-1 text-sm" placeholder="New item" value={add.name} onChange={(x) => setAdd({ ...add, name: x.target.value })} />
        <input className="border-2 border-ink p-1 text-sm" value={add.unit} onChange={(x) => setAdd({ ...add, unit: x.target.value })} />
        <input className="border-2 border-ink p-1 text-sm" placeholder="price" value={add.price} onChange={(x) => setAdd({ ...add, price: x.target.value })} />
        <button type="button" className={btnSun} onClick={async () => { if (await save({ name: add.name, unit: add.unit, price: add.price === "" ? null : Number(add.price) })) setAdd({ name: "", unit: "each", price: "" }); }}>Add</button>
      </div>
    </section>
  );
}

function Settings({ s, save }: { s: SiteSettings; save: (b: Record<string, unknown>) => Promise<boolean | void> }) {
  const [live, setLive] = useState(s.liveWriteback);
  const [jobs, setJobs] = useState(s.liveJobs.join(", "));
  const [lines, setLines] = useState(s.lineItems);
  const [wait, setWait] = useState(String(s.noShowWaitMin));
  const [exp, setExp] = useState(s.exportLimitText);
  const [phone, setPhone] = useState(s.officePhone || "");
  return (
    <section className="space-y-4" data-testid="site-settings">
      <div className={card}>
        <h2 className="font-bold">ServiceM8 write-back (variations, layout approvals, I'm stuck)</h2>
        <label className="flex gap-2 items-center mt-2"><input type="checkbox" className="h-5 w-5" checked={live} onChange={(e) => setLive(e.target.checked)} data-testid="set-live" /> Write to ServiceM8 for real</label>
        <label className="block mt-2 text-sm">Job numbers that get live writes (comma separated; * = every job; blank = none)
          <input className="w-full border-2 border-ink p-2 mt-1" value={jobs} onChange={(e) => setJobs(e.target.value)} placeholder="* for every job, or e.g. 10482" />
        </label>
        <label className="flex gap-2 items-center mt-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={lines} onChange={(e) => setLines(e.target.checked)} /> Add priced variation lines as job line items (as well as the note and signed PDF)</label>
        <p className="text-xs text-muted mt-1">Writes only happen when a tech or the office acts on a job (nothing is sent in bulk). Leave and warranty jobs aren't affected by this switch.</p>
      </div>
      <div className={card}>
        <h2 className="font-bold">Field settings</h2>
        <label className="block mt-2 text-sm">Customer no-show wait before escalating (minutes)
          <input className="w-24 block border-2 border-ink p-2 mt-1" inputMode="numeric" value={wait} onChange={(e) => setWait(e.target.value)} data-testid="set-wait" />
        </label>
        <p className="text-xs text-muted">Used in the "No access / customer not home" stop-work guide and by the I'm stuck AI.</p>
        <label className="block mt-3 text-sm">Export-limit wording (commissioning guides, job brief, I'm stuck AI)
          <textarea className="w-full border-2 border-ink p-2 mt-1 min-h-28" value={exp} onChange={(e) => setExp(e.target.value)} data-testid="set-export" />
        </label>
        <label className="block mt-3 text-sm">Office phone (tap-to-call on the job brief when a job has no prelim approval)
          <input className="w-full border-2 border-ink p-2 mt-1" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="set-office-phone" />
        </label>
        <p className="text-xs text-muted">Blank = the brief shows "Ask the office" (I'm stuck) instead of a call button.</p>
        <p className="text-xs text-muted mt-1">"Meter number confirmed on site" notes go to ServiceM8 only through the write-back switch above (dry run while it's off).</p>
      </div>
      <button type="button" className={btnSun} onClick={() => save({ liveWriteback: live, liveJobs: jobs, lineItems: lines, noShowWaitMin: Number(wait), exportLimitText: exp, officePhone: phone })} data-testid="set-save">Save settings</button>
    </section>
  );
}
