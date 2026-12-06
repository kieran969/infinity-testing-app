"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { btn, btnSun, card, Err, Ok } from "@/components/stock/Office";
import { Md } from "@/components/site/Md";
import { api, postJson } from "@/lib/client/fetch";
import type { StuckThread } from "@/lib/site/types";

const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Perth", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Office view of one I'm stuck conversation: reply (pushes to the tech), close, add the fix to the handbook FAQ. */
export default function AdminStuckThread() {
  const { id } = useParams<{ id: string }>();
  const [t, setT] = useState<StuckThread | null>(null);
  const [reply, setReply] = useState("");
  const [faq, setFaq] = useState<{ question: string; answer: string } | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await api<{ thread: StuckThread }>(`/api/admin/site?op=thread&id=${encodeURIComponent(id)}`);
    if (r.ok) setT(r.data.thread);
    else setError(r.status === 403 ? "Needs an admin PIN." : r.data.error || "Not found.");
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  const post = async (op: string, body: Record<string, unknown>, ok: string) => {
    setError("");
    const r = await postJson("/api/admin/site", { op, id, ...body });
    if (!r.ok) return setError(r.data.error || Object.values((r.data as { issues?: Record<string, string> }).issues || {})[0] || "Could not save."), false;
    setT((r.data as { thread: StuckThread }).thread);
    setMsg(ok);
    return true;
  };
  return (
    <>
      <Header title="OFFICE · I'M STUCK" back="/admin/site" />
      <main className="px-3 py-4 mx-auto pb-24 max-w-2xl">
        <Err msg={error} />
        <Ok msg={msg} />
        {t && (
          <>
            <h1 className="text-xl font-bold">Job {t.jobNumber} · {t.staffName}</h1>
            <p className="text-sm text-muted">{t.address} · {t.status}{t.outcome ? ` · ${t.outcome}` : ""}{t.fix ? ` · fix: ${t.fix}` : ""}</p>
            <ul className="mt-3 space-y-2" data-testid="admin-thread">
              {t.messages.map((m) => (
                <li key={m.id} className={`${card} ${m.role === "tech" ? "bg-sun/30" : m.role === "office" ? "border-ok" : ""}`}>
                  <p className="text-xs font-bold">{m.role === "ai" ? "AI" : m.authorName} · {when(m.at)}</p>
                  {m.text && <div className="text-sm mt-1"><Md text={m.text} /></div>}
                  {m.transcript && <p className="text-sm italic">🎙 “{m.transcript}”</p>}
                  {m.photoIds.length > 0 && <div className="mt-1 flex gap-1 flex-wrap">{m.photoIds.map((p) => <a key={p} href={`/api/stock/photo/${p}`} target="_blank" rel="noreferrer"><img src={`/api/stock/photo/${p}`} alt="" className="h-24 w-24 object-cover border border-ink" /></a>)}</div>}
                  {!!m.sources?.length && <ul className="text-[11px] mt-1 list-disc pl-4">{m.sources.map((s) => <li key={s.url}><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}</ul>}
                </li>
              ))}
            </ul>
            {t.status !== "closed" && (
              <div className={`${card} mt-3`}>
                <textarea className="w-full border-2 border-ink p-2 min-h-24" value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Answer the tech (they get a notification; the answer is noted on the ServiceM8 job when write-back is on)" data-testid="office-reply" />
                <div className="flex gap-2 mt-2">
                  <button type="button" className={btnSun} disabled={reply.trim().length < 2} onClick={async () => { if (await post("stuck-reply", { text: reply }, "Sent to the tech.")) setReply(""); }} data-testid="office-send">Send answer</button>
                  <button type="button" className={btn} onClick={() => post("stuck-close", {}, "Closed.")}>Close</button>
                </div>
              </div>
            )}
            <div className={`${card} mt-3`}>
              <p className="font-bold text-sm">Handbook FAQ {t.handbook ? "✓ added" : t.faqSuggested ? "(suggested by the tech's fix)" : ""}</p>
              {!t.handbook && !faq && <button type="button" className={`${btn} mt-2`} onClick={() => setFaq({ question: t.messages.find((m) => m.role === "tech")?.text || "", answer: t.fix || [...t.messages].reverse().find((m) => m.role === "office")?.text || "" })} data-testid="faq-open">Add to handbook</button>}
              {faq && !t.handbook && (
                <div className="mt-2 space-y-2">
                  <input className="w-full border-2 border-ink p-2 text-sm" value={faq.question} onChange={(e) => setFaq({ ...faq, question: e.target.value })} placeholder="Question" />
                  <textarea className="w-full border-2 border-ink p-2 text-sm min-h-20" value={faq.answer} onChange={(e) => setFaq({ ...faq, answer: e.target.value })} placeholder="Answer" />
                  <button type="button" className={btnSun} onClick={async () => { if (await post("stuck-handbook", { on: true, ...faq }, "Added to the handbook FAQ.")) setFaq(null); }}>Save to handbook</button>
                </div>
              )}
            </div>
            {t.writebacks.length > 0 && (
              <div className="mt-3 text-xs text-muted">ServiceM8: {t.writebacks.map((w) => `${w.mode} ${when(w.at)}${w.ok ? "" : " failed"}`).join(" · ")}</div>
            )}
          </>
        )}
      </main>
    </>
  );
}
