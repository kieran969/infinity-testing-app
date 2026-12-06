"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Header } from "@/components/Header";
import { Md } from "@/components/site/Md";
import { PhotoStrip } from "@/components/site/PhotoStrip";
import { VoiceNote } from "@/components/site/VoiceNote";
import { kvGet, kvSet } from "@/lib/client/db";
import { loadContent, newClientId, sendSite, useOnline } from "@/lib/client/site";
import type { RawPhoto } from "@/lib/client/stock";
import { speak, stopSpeaking } from "@/lib/client/voice";
import { supportIn } from "@/components/site/guides-ui";
import { dialNumbers, parseGuides, searchGuides, supportHours, type Guides } from "@/lib/site/guides";
import type { StuckMessage, StuckThread } from "@/lib/site/types";

type Job = { uuid: string; jobNumber: string; address: string; companyName: string; description: string };
type LocalMsg = StuckMessage & { pending?: boolean; local?: boolean; photosRaw?: RawPhoto[] };

/** I'm stuck: AI fault finding one step at a time, with the office as the fallback. Works with no signal (saved guides). */
export default function StuckPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const online = useOnline();
  const [job, setJob] = useState<Job | null>(null);
  const [threads, setThreads] = useState<StuckThread[] | null>(null);
  const [thread, setThread] = useState<StuckThread | null>(null);
  const [local, setLocal] = useState<LocalMsg[]>([]);
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("");
  const [photos, setPhotos] = useState<RawPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [guides, setGuides] = useState<Guides | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fix, setFix] = useState("");
  const [tid, setTid] = useState<string | null>(null);
  const [newOne, setNewOne] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTid(new URLSearchParams(window.location.search).get("t"));
    fetch(`/api/jobs/${id}`).then((r) => r.json()).then((d) => d.job && setJob(d.job)).catch(() => undefined);
    loadContent().then((f) => setGuides(parseGuides(f))).catch(() => undefined);
    kvGet<LocalMsg[]>(`stuck-local:${id}`).then((m) => m && setLocal(m));
  }, [id]);

  const loadThreads = useCallback(() => {
    fetch(`/api/site?op=job&job=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : { threads: [] }))
      .then((d) => setThreads(d.threads || []))
      .catch(() => setThreads([]));
  }, [id]);
  const loadThread = useCallback((t: string) => {
    fetch(`/api/site?op=thread&id=${encodeURIComponent(t)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.thread && setThread(d.thread))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (tid) loadThread(tid);
    else loadThreads();
  }, [tid, loadThread, loadThreads]);
  // Office answers arrive while escalated: check every 15 s.
  useEffect(() => {
    if (!thread || !["open", "answered"].includes(thread.status) || !online) return;
    const t = setInterval(() => loadThread(thread.id), 15000);
    return () => clearInterval(t);
  }, [thread, online, loadThread]);
  // Back in signal: synced local questions get their AI reply.
  useEffect(() => {
    if (!online || !local.length) return;
    const t = setInterval(async () => {
      const first = local.find((m) => m.local);
      const sent = first ? await kvGet<{ thread?: StuckThread }>(`site-sent:${first.id}`) : null;
      if (sent?.thread) {
        await kvSet(`stuck-local:${id}`, []);
        setLocal([]);
        setTid(sent.thread.id);
        router.replace(`/jobs/${id}/stuck?t=${sent.thread.id}`);
      } else if (thread) {
        loadThread(thread.id);
        const pend = (await kvGet<unknown[]>("site-queue")) || [];
        if (!pend.length) {
          await kvSet(`stuck-local:${id}`, []);
          setLocal([]);
        }
      }
    }, 3000);
    return () => clearInterval(t);
  }, [online, local, id, thread, router, loadThread]);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.messages.length, local.length, busy]);

  const brandGuess = supportIn(guides, [...(thread?.messages || []), ...local].filter((m) => m.role !== "ai").map((m) => `${m.text} ${m.transcript}`).join(" ")) || supportIn(guides, [...(thread?.messages || [])].map((m) => m.text).join(" ")) || supportIn(guides, job?.description || "");
  const shortBrand = brandGuess ? brandGuess.brand.split(/[\s(]+/)[0] : "";
  const brandTel = brandGuess ? dialNumbers(brandGuess.phone)[0]?.tel || "" : "";

  async function send() {
    const msgText = text.trim();
    if (!msgText && !voice && !photos.length) return;
    setBusy(true);
    setError("");
    const clientId = newClientId();
    const body = thread ? { id: thread.id, text: msgText, transcript: voice } : { jobUuid: id, jobNumber: job?.jobNumber || "", address: job?.address || "", text: msgText, transcript: voice };
    const r = await sendSite({ clientId, localId: clientId, op: thread ? "stuck-say" : "stuck-start", label: `I'm stuck: job ${job?.jobNumber}`, body, photos });
    setBusy(false);
    if (!r.ok) return setError(r.error || "Could not send.");
    const mine: LocalMsg = { id: clientId, author: "me", authorName: "You", role: "tech", text: msgText, transcript: voice, photoIds: [], at: new Date().toISOString(), pending: !!r.queued, local: !thread, photosRaw: photos };
    setText("");
    setVoice("");
    setPhotos([]);
    if (r.queued) {
      // Offline: answer from the saved guides now; the AI picks up the whole conversation when signal returns.
      const all = guides ? searchGuides(guides, `${msgText} ${voice}`.slice(0, 400), 12) : [];
      const top = all[0]?.score || 0;
      const hits = [...all.filter((h) => h.type === "fault"), ...all.filter((h) => h.type === "tree")].filter((h) => h.score >= top * 0.6).slice(0, 2);
      const help: LocalMsg = {
        id: `${clientId}-help`, author: "offline", authorName: "Saved guides", role: "ai", photoIds: [], transcript: "", at: new Date().toISOString(), fallback: true,
        text: [
          "**No signal: the AI is offline.** Your question is saved and the AI will reply with the whole conversation when you're back in signal. Meanwhile, from the saved guides (isolate and prove dead before any hands-on check):",
          ...hits.map((h) => {
            if (h.type === "fault" && guides) {
              const f = guides.faults[Number(h.ref.split(":")[1])];
              return `**${f.brand} ${f.code}${f.title ? `: ${f.title}` : ""}**\n${f.meaning}\n${f.steps.slice(0, 6).map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
            }
            return `**Stop-work guide: ${h.title}** (Guides > Stop-work)`;
          }),
          hits.length ? "" : "No saved guide matches. Try the Fault finder (codes) or the Stop-work guides.",
        ].filter(Boolean).join("\n\n"),
      };
      const next = [...local, { ...mine, photosRaw: undefined }, help];
      setLocal(next);
      await kvSet(`stuck-local:${id}`, next);
      return;
    }
    const t = r.data?.thread as StuckThread;
    setThread(t);
    if (!tid) {
      setTid(t.id);
      router.replace(`/jobs/${id}/stuck?t=${t.id}`);
    }
  }

  async function outcome(o: "fixed" | "warranty" | "escalate" | "called") {
    if (!thread) return;
    setBusy(true);
    const res = await fetch("/api/site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "stuck-outcome", id: thread.id, outcome: o, fix }) });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return setError(d.error || Object.values(d.issues || {})[0] || "Could not save.");
    setThread(d.thread);
    setFixing(false);
    if (o === "warranty" && d.prefill) {
      const p = d.prefill as { faultDescription: string; errorCodes: string; make: string; model: string; serial: string };
      await kvSet(`warranty-prefill:${id}`, { faultDescription: p.faultDescription, errorCodes: p.errorCodes, ...(p.make ? { inverterMake: p.make } : {}), ...(p.model ? { inverterModel: p.model } : {}), ...(p.serial ? { inverterSerial: p.serial } : {}) });
      router.push(`/jobs/${id}?form=warranty-claim`);
    }
  }

  const msgs: LocalMsg[] = [...(thread?.messages || []), ...local.filter((m) => !thread || m.pending || m.role === "ai")];
  const lastAi = [...(thread?.messages || [])].reverse().find((m) => m.role === "ai");
  const suggest = new Set(lastAi?.suggest || []);

  // Thread list for this job
  if (!tid && !newOne && threads && threads.length > 0 && !local.length) {
    return (
      <>
        <Header back={`/jobs/${id}`} title={`I'M STUCK ${job?.jobNumber || ""}`} />
        <main className="p-4 max-w-lg mx-auto">
          <button type="button" className="tap w-full bg-ink text-sun font-bold text-lg" onClick={() => setNewOne(true)} data-testid="stuck-new">+ New question</button>
          <ul className="mt-4 space-y-2">
            {threads.map((t) => (
              <li key={t.id}>
                <Link href={`/jobs/${id}/stuck?t=${t.id}`} onClick={() => setTid(t.id)} className="block border-2 border-ink bg-white p-3">
                  <span className="text-xs font-bold">{t.status === "ai" ? "With the AI" : t.status === "open" ? "Waiting on the office" : t.status === "answered" ? "Office answered" : `Closed${t.outcome ? ` (${t.outcome})` : ""}`}</span>
                  <span className="block text-sm">{(t.messages[0]?.text || t.messages[0]?.transcript || "Photos").slice(0, 120)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </main>
      </>
    );
  }

  return (
    <>
      <Header back={`/jobs/${id}`} title={`I'M STUCK ${job?.jobNumber || ""}`} />
      <main className="px-3 py-3 max-w-lg mx-auto pb-48" data-testid="stuck-chat">
        {!online && <p className="bg-danger text-white text-sm font-bold p-2 mb-2" data-testid="ai-offline">AI offline (no signal). Saved guides answer for now; your messages send when you're back in signal.</p>}
        {msgs.length === 0 && (
          <div className="bg-surface border-2 border-ink p-3 text-sm">
            <p className="font-bold">What's going on?</p>
            <p className="mt-1">Photo of the error screen or the problem, a voice note or a few words. The AI knows this job (notes, materials, attachments), past jobs, the handbook, fault codes and stock, and searches the web. It goes one step at a time. If it can't sort it, send it to the office.</p>
            <p className="mt-2 font-bold">Safety first: isolate and prove dead before hands-on checks. Never bypass protection.</p>
          </div>
        )}
        <ul className="space-y-3">
          {msgs.map((m) => (
            <li key={m.id} className={`p-3 border-2 ${m.role === "tech" ? "ml-8 bg-sun/40 border-ink" : m.role === "office" ? "mr-8 bg-ok/10 border-ok" : "mr-6 bg-white border-ink"}`} data-testid={`msg-${m.role}`}>
              <p className="text-xs font-bold mb-1">
                {m.role === "ai" ? (m.fallback ? "Saved guides (AI not available)" : "Fault-finding AI") : m.role === "office" ? `Office: ${m.authorName}` : m.authorName}
                {m.pending && <span className="ml-2 bg-ink text-sun px-1">waiting for signal</span>}
              </p>
              {m.text && (m.role === "ai" || m.role === "office" ? <Md text={m.text} /> : <p className="whitespace-pre-wrap text-sm">{m.text}</p>)}
              {m.transcript && <p className="text-sm italic mt-1">🎙 “{m.transcript}”</p>}
              {(m.photoIds.length > 0 || (m.photosRaw?.length ?? 0) > 0) && (
                <div className="mt-2 flex gap-1 overflow-x-auto">
                  {m.photoIds.map((p) => <img key={p} src={`/api/stock/photo/${p}`} alt="" className="h-20 w-20 object-cover border border-ink" />)}
                  {m.photosRaw?.map((p, i) => <img key={i} src={`data:${p.mime};base64,${p.base64}`} alt="" className="h-20 w-20 object-cover border border-ink" />)}
                </div>
              )}
              {m.role === "ai" && (m.sources?.length || 0) > 0 && (
                <div className="mt-2 text-xs" data-testid="ai-sources">
                  <p className="font-bold">Sources</p>
                  <ul className="list-disc pl-4">{m.sources!.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer" className="underline break-all">{s.title}</a></li>)}</ul>
                </div>
              )}
              {m.role === "ai" && (m.refs?.length || 0) > 0 && <p className="mt-1 text-[11px] text-muted">Checked: {m.refs!.join(" · ")}</p>}
              {m.role === "ai" && !m.local && m.author !== "offline" && m.text && (
                <button type="button" className="mt-1 text-xs underline" onClick={() => { stopSpeaking(); void speak(m.text); }}>🔊 Read aloud</button>
              )}
            </li>
          ))}
          {busy && <li className="mr-6 p-3 border-2 border-line bg-white text-sm" data-testid="ai-thinking">Thinking… (checking the job, guides and the web)</li>}
        </ul>
        {thread?.status === "open" && <p className="mt-3 bg-sun p-2 text-sm font-bold" data-testid="waiting-office">Sent to the office. You'll get a notification when they answer.</p>}
        {thread?.status === "closed" && thread.outcome === "fixed" && <p className="mt-3 bg-ok text-white p-2 text-sm font-bold">Fixed: {thread.fix} {thread.writebacks.at(-1)?.mode === "dry-run" ? "(note prepared for ServiceM8; live write-back is off)" : "(note added to the ServiceM8 job)"}</p>}
        {suggest.has("stop-work") && <Link href="/guides/stop-work" className="mt-3 block bg-danger text-white font-bold p-3 border-2 border-ink">⛔ Stop-work guide: make it safe first</Link>}
        {error && <p className="text-danger font-bold mt-2">{error}</p>}
        <div ref={end} />
      </main>
      <div className="fixed bottom-0 inset-x-0 bg-paper border-t-2 border-ink p-2 safe-bottom">
        <div className="max-w-lg mx-auto">
          {thread && thread.status !== "closed" && (
            <div className="grid grid-cols-4 gap-1 mb-2" data-testid="outcomes">
              <button type="button" onClick={() => setFixing(!fixing)} className={`py-2 text-xs font-bold border-2 border-ink ${suggest.has("fixed") ? "bg-ok text-white" : "bg-white"}`} data-testid="out-fixed">✅ Fixed</button>
              <button type="button" onClick={() => outcome("warranty")} disabled={busy || !online} className={`py-2 text-xs font-bold border-2 border-ink ${suggest.has("warranty") ? "bg-sun" : "bg-white"}`} data-testid="out-warranty">🛡 Warranty</button>
              <button type="button" onClick={() => outcome("escalate")} disabled={busy || !online || thread.status === "open"} className={`py-2 text-xs font-bold border-2 border-ink ${suggest.has("escalate") ? "bg-sun" : "bg-white"}`} data-testid="out-escalate">📣 Office</button>
              {brandGuess && brandTel ? (
                <a href={brandTel} onClick={() => outcome("called")} className={`py-2 grid place-items-center text-xs font-bold border-2 border-ink text-center truncate ${suggest.has("call") ? "bg-sun" : "bg-white"}`} data-testid="out-call">📞 {shortBrand}</a>
              ) : (
                <Link href="/guides/support" className="py-2 grid place-items-center text-xs font-bold border-2 border-ink bg-white text-center" data-testid="out-call">📞 Support</Link>
              )}
            </div>
          )}
          {brandGuess && (
            <p className="text-[11px] text-muted mb-1 truncate">
              {brandGuess.brand} tech support {dialNumbers(brandGuess.phone)[0]?.display || brandGuess.phone}{supportHours(brandGuess).perth ? `, ${supportHours(brandGuess).perth}` : ""}
            </p>
          )}
          {fixing && (
            <div className="mb-2 flex gap-1">
              <input className="tap flex-1 border-2 border-ink px-2 text-sm" value={fix} onChange={(e) => setFix(e.target.value)} placeholder="What fixed it?" data-testid="fix-text" />
              <button type="button" className="tap px-3 bg-ok text-white font-bold text-sm" onClick={() => outcome("fixed")} disabled={busy || fix.trim().length < 3} data-testid="fix-save">Save</button>
            </div>
          )}
          {voice && <p className="text-xs italic mb-1">🎙 “{voice}” <button type="button" className="underline" onClick={() => setVoice("")}>remove</button></p>}
          <div className="flex gap-1 items-stretch">
            <PhotoStrip photos={photos} onChange={setPhotos} max={4} testId="stuck-photos" small />
            <VoiceNote compact onText={(t) => setVoice((v) => `${v} ${t}`.trim())} />
            <textarea className="flex-1 min-w-0 border-2 border-ink p-2 text-sm h-12" value={text} onChange={(e) => setText(e.target.value)} placeholder={thread ? "What did you find?" : "What's happening?"} data-testid="stuck-text" />
            <button type="button" className="px-3 bg-ink text-sun font-bold" onClick={send} disabled={busy || (!text.trim() && !voice && !photos.length)} data-testid="stuck-send">Send</button>
          </div>
        </div>
      </div>
    </>
  );
}
