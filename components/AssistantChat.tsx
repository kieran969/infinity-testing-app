"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AssistantAction, AssistantFlag, AssistantSource, AssistantTurn } from "@/lib/assistant";
import type { FieldValue } from "@/lib/sheets/types";
import { record, releaseMic, speak, stepCommand, stopSpeaking, transcribeClip, unlockAudio, voiceSupported, type Recording } from "@/lib/client/voice";

type Props = {
  templateId?: string;
  sectionId?: string;
  sectionTitle?: string;
  values: Record<string, FieldValue>;
  job?: { jobNumber?: string; address?: string; clientName?: string };
  jobId?: string;
  onFocus: (id: string) => void;
  onReview: (summary: string) => void;
};

type Part = { heading: string; start: number };
type Turn = AssistantTurn & {
  steps?: string[];
  stepParts?: Part[];
  stepsFrom?: "handbook" | "ai" | null;
  source?: AssistantSource | null;
  actions?: AssistantAction[];
  askWho?: string;
  notCovered?: boolean;
  brandFacts?: { brand: string; term: string; labour: string; claimWindow: string; returnRule: string; preApproval: boolean } | null;
};

/** Steps split into the handbook's parts (each part numbered from 1, like the handbook). */
function partsOf(t: Turn): { heading: string; start: number; steps: string[] }[] {
  const steps = t.steps || [];
  const parts = t.stepParts?.length ? t.stepParts : [{ heading: "", start: 0 }];
  return parts.map((p, i) => ({ heading: p.heading, start: p.start, steps: steps.slice(p.start, parts[i + 1]?.start ?? steps.length) }));
}

function partAt(t: Turn, i: number): { heading: string; n: number; of: number } {
  const p = [...partsOf(t)].reverse().find((x) => x.start <= i) || { heading: "", start: 0, steps: t.steps || [] };
  return { heading: p.heading, n: i - p.start + 1, of: p.steps.length };
}

function spokenAnswer(t: Turn): string {
  const steps = partsOf(t)
    .map((p) => [p.heading, ...p.steps.map((s, i) => `Step ${i + 1}. ${s}`)].filter(Boolean).join(" "))
    .join(" ");
  return [t.content, steps, t.askWho ? `Ask: ${t.askWho}` : ""].filter(Boolean).join(" ");
}

export function AssistantChat(props: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [flags, setFlags] = useState<AssistantFlag[]>([]);
  const [draft, setDraft] = useState("");
  const [mic, setMic] = useState<"idle" | "recording" | "hearing">("idle");
  const [speakingAt, setSpeakingAt] = useState<number | null>(null);
  const [stepMode, setStepMode] = useState<{ turn: number; i: number; handsFree: boolean } | null>(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef<Recording | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const voice = typeof window !== "undefined" && voiceSupported();

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns.length, busy]);

  async function ask(intent: "check" | "how" | "chat", text?: string) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("AI needs signal");
      setOpen(true);
      return;
    }
    const nextTurns: Turn[] = text ? [...turns, { role: "user" as const, content: text }] : turns;
    if (text) setTurns(nextTurns);
    setBusy(true);
    setError("");
    setOpen(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent,
          templateId: props.templateId,
          sectionId: props.sectionId,
          values: props.values,
          job: props.job,
          messages: nextTurns.map((t) => ({ role: t.role, content: t.steps?.length ? `${t.content}\n${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : t.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI needs signal");
      setTurns((current) => [
        ...current,
        { role: "assistant", content: data.reply, steps: data.steps || [], stepParts: data.stepParts || [], stepsFrom: data.stepsFrom || null, source: data.source || null, actions: data.actions || [], askWho: data.askWho || "", notCovered: !!data.notCovered, brandFacts: data.brandFacts || null },
      ]);
      setFlags(data.flags || []);
      if (intent === "check" && data.reply) props.onReview(data.reply);
    } catch (err) {
      setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "AI needs signal");
    } finally {
      setBusy(false);
    }
  }

  async function micTap() {
    unlockAudio();
    stopSpeaking();
    setSpeakingAt(null);
    if (mic === "recording") return recRef.current?.stop();
    if (mic !== "idle") return;
    setError("");
    try {
      const rec = await record({ maxMs: 45_000, autoStop: true, noSpeechMs: 10_000 });
      recRef.current = rec;
      setMic("recording");
      const blob = await rec.done;
      recRef.current = null;
      if (!stepMode?.handsFree) releaseMic();
      if (!blob) {
        setMic("idle");
        return setError("Didn't hear anything. Tap the mic and speak.");
      }
      setMic("hearing");
      const text = await transcribeClip(blob);
      setMic("idle");
      if (!text.trim()) return setError("Didn't catch that. Try again or type it.");
      void ask("chat", text.trim());
    } catch (err) {
      setMic("idle");
      releaseMic();
      const m = err instanceof Error ? err.message : "";
      setError(/denied|NotAllowed|Permission/i.test(m) ? "Microphone is blocked. Allow it in Settings › Safari (or the app) › Microphone." : m || "Microphone not available.");
    }
  }

  async function speakTurn(i: number) {
    unlockAudio();
    if (speakingAt === i) {
      stopSpeaking();
      return setSpeakingAt(null);
    }
    setSpeakingAt(i);
    await speak(spokenAnswer(turns[i]));
    setSpeakingAt((cur) => (cur === i ? null : cur));
  }

  // Step-by-step mode: read one step, then (hands-free) listen for "next" / "repeat" / "back" / "stop".
  const runId = useRef(0);
  useEffect(() => {
    if (!stepMode) return;
    const id = ++runId.current;
    const steps = turns[stepMode.turn]?.steps || [];
    const alive = () => runId.current === id;
    (async () => {
      const n = steps.length;
      const last = stepMode.i === n - 1;
      const at = partAt(turns[stepMode.turn], stepMode.i);
      await speak(`${at.n === 1 && at.heading ? `${at.heading}. ` : ""}Step ${at.n} of ${at.of}. ${steps[stepMode.i]}${last ? ". That was the last step." : ""}`);
      if (!alive() || !stepMode.handsFree) return;
      for (let tries = 0; tries < 6 && alive(); tries++) {
        setListening(true);
        let rec: Recording;
        try {
          rec = await record({ maxMs: 7000, autoStop: true, noSpeechMs: 6500 });
        } catch {
          setListening(false);
          setStepMode((s) => (s ? { ...s, handsFree: false } : s));
          return setError("Microphone not available: use the buttons.");
        }
        recRef.current = rec;
        const blob = await rec.done;
        recRef.current = null;
        setListening(false);
        if (!alive()) return;
        if (!blob) continue;
        const cmd = stepCommand(await transcribeClip(blob).catch(() => ""));
        if (!alive()) return;
        if (cmd === "next") return setStepMode((s) => (s ? (s.i + 1 < n ? { ...s, i: s.i + 1 } : null) : s));
        if (cmd === "back") return setStepMode((s) => (s ? { ...s, i: Math.max(0, s.i - 1) } : s));
        if (cmd === "repeat") return setStepMode((s) => (s ? { ...s } : s));
        if (cmd === "stop") return setStepMode(null);
      }
    })();
    return () => {
      runId.current++;
      stopSpeaking();
      recRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepMode]);
  useEffect(() => {
    if (!stepMode) {
      setListening(false);
      releaseMic();
    }
  }, [stepMode]);

  const formHref = (templateId: string) => (props.jobId ? `/jobs/${props.jobId}/plates?template=${templateId}` : `/jobs?form=${templateId}`);
  const stepTurn = stepMode ? turns[stepMode.turn] : null;

  return (
    <>
      <button
        type="button"
        data-testid="ai-chat-button"
        className="fixed bottom-28 right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-sun text-ink font-bold shadow-card"
        onClick={() => setOpen(true)}
      >
        AI
      </button>
      {open && (
        <div className="fixed inset-x-0 bottom-0 top-16 z-50 flex flex-col bg-paper" data-testid="ai-chat">
          <div className="flex items-center justify-between bg-ink px-4 py-3 text-white">
            <div>
              <p className="font-bold">Infinity assistant</p>
              <p className="text-xs text-sun">Guidance from the handbook. It does not change your results.</p>
            </div>
            <button
              type="button"
              className="tap px-3 font-bold text-sun"
              onClick={() => {
                setStepMode(null);
                stopSpeaking();
                setOpen(false);
              }}
            >
              Close
            </button>
          </div>
          <div className="flex gap-2 overflow-x-auto px-3 py-3">
            {props.templateId && (
              <button type="button" className="tap shrink-0 bg-sun px-3 font-bold text-ink" disabled={busy} onClick={() => ask("check")}>
                Check my answers
              </button>
            )}
            {props.templateId && (
              <button type="button" className="tap shrink-0 border-2 border-ink px-3 font-bold" disabled={busy} onClick={() => ask("how", `How do I do this step? ${props.sectionTitle || ""}`)}>
                How do I do this?
              </button>
            )}
            <button type="button" className="tap shrink-0 border-2 border-ink px-3 font-bold" data-testid="ai-stickers" disabled={busy} onClick={() => ask("chat", "What stickers go where on this job?")}>
              What stickers go where?
            </button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4" data-testid="ai-turns">
            {!turns.length && !busy && (
              <p className="text-sm text-muted">
                Ask how we do something (e.g. “how do I lodge a NOC?”, “who approves a discount?”) or what to do on site (“customer says the Fronius is under warranty”). Tap 🎤 to talk.
              </p>
            )}
            {turns.map((turn, index) =>
              turn.role === "user" ? (
                <p key={index} className="whitespace-pre-wrap bg-ink p-3 text-sm text-white">{turn.content}</p>
              ) : (
                <div key={index} className="border border-line bg-white p-3 text-sm" data-testid="ai-answer">
                  <p className="whitespace-pre-wrap">{turn.content}</p>
                  {turn.brandFacts && (
                    <dl className="mt-2 border-l-4 border-sun bg-paper p-2 text-xs" data-testid="ai-brand-facts">
                      <dt className="font-bold">{turn.brandFacts.brand} warranty (brand table)</dt>
                      <dd>Term: {turn.brandFacts.term}</dd>
                      <dd>Labour: {turn.brandFacts.labour}</dd>
                      <dd>Claim window: {turn.brandFacts.claimWindow}</dd>
                      {turn.brandFacts.returnRule && <dd>Faulty unit return: {turn.brandFacts.returnRule}</dd>}
                      {turn.brandFacts.preApproval && <dd className="font-bold">Needs RMA / written approval before any swap.</dd>}
                    </dl>
                  )}
                  {!!turn.steps?.length &&
                    partsOf(turn).map((p, k) => (
                      <div key={k} className="mt-2">
                        {p.heading && <p className="font-bold">{p.heading}</p>}
                        <ol className="mt-1 list-decimal space-y-1 pl-5" data-testid="ai-steps">
                          {p.steps.map((s, i) => <li key={i}>{s}</li>)}
                        </ol>
                      </div>
                    ))}
                  {turn.stepsFrom === "handbook" && <p className="mt-1 text-xs text-muted">Steps exactly as written in the handbook.</p>}
                  {turn.askWho && <p className="mt-2 font-bold">Ask: {turn.askWho}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="tap border-2 border-ink px-3 font-bold" onClick={() => speakTurn(index)} data-testid="ai-speak" aria-label="Read aloud">
                      {speakingAt === index ? "■ Stop" : "🔊 Read aloud"}
                    </button>
                    {!!turn.steps?.length && (
                      <button
                        type="button"
                        className="tap border-2 border-ink px-3 font-bold"
                        data-testid="ai-step-mode"
                        onClick={() => {
                          unlockAudio();
                          stopSpeaking();
                          setSpeakingAt(null);
                          setStepMode({ turn: index, i: 0, handsFree: voice });
                        }}
                      >
                        ▶ Step by step
                      </button>
                    )}
                    {turn.source && (
                      <Link href={`/handbook/${turn.source.slug}#${turn.source.anchor}`} className="tap grid place-items-center border-2 border-ink px-3 font-bold" data-testid="ai-source" onClick={() => setOpen(false)}>
                        Open full section
                      </Link>
                    )}
                    {turn.actions?.map((a) => (
                      <Link key={a.templateId} href={a.href || formHref(a.templateId)} className="tap grid place-items-center bg-sun px-3 font-bold" data-testid={a.type === "open_link" ? "ai-open-link" : "ai-open-form"} onClick={() => setOpen(false)}>
                        {a.type === "open_link" || props.jobId ? a.label : "Open Warranty Claim form (pick the job)"}
                      </Link>
                    ))}
                  </div>
                  {turn.source && <p className="mt-2 text-xs text-muted">From the handbook: {turn.source.title} › {turn.source.heading}</p>}
                </div>
              ),
            )}
            {flags.map((flag) => (
              <button
                key={flag.id}
                type="button"
                className="block w-full border-2 border-alert bg-red-50 p-3 text-left"
                onClick={() => {
                  props.onFocus(flag.id);
                  setOpen(false);
                }}
              >
                <span className="font-bold text-alert">{flag.label}</span>
                <span className="mt-1 block text-sm">{flag.reason}</span>
                {flag.recheck && <span className="mt-1 block text-sm">Re-check: {flag.recheck}</span>}
              </button>
            ))}
            {error && <p className="font-bold text-alert">{error}</p>}
            {busy && <p className="text-sm">Thinking…</p>}
            <div ref={endRef} />
          </div>
          <form
            className="flex gap-2 border-t border-line bg-white p-3 safe-bottom"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draft.trim()) return;
              const text = draft.trim();
              setDraft("");
              ask("chat", text);
            }}
          >
            {voice && (
              <button
                type="button"
                className={`tap w-12 shrink-0 font-bold ${mic === "recording" ? "bg-alert text-white animate-pulse" : "border-2 border-ink"}`}
                onClick={micTap}
                disabled={busy || mic === "hearing"}
                data-testid="ai-mic"
                aria-label={mic === "recording" ? "Stop recording" : "Ask by voice"}
              >
                {mic === "recording" ? "■" : mic === "hearing" ? "…" : "🎤"}
              </button>
            )}
            <input
              className="tap min-w-0 flex-1 border-2 border-ink px-3"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={mic === "recording" ? "Listening… tap ■ when done" : props.job?.jobNumber ? `Ask about job ${props.job.jobNumber}` : "Ask anything, or tap 🎤"}
            />
            <button className="tap bg-ink px-4 font-bold text-sun" type="submit" disabled={busy}>
              Send
            </button>
          </form>
          {stepMode && stepTurn?.steps && (
            <div className="fixed inset-0 z-[60] flex flex-col bg-ink text-white" data-testid="ai-step-overlay">
              <div className="flex items-center justify-between px-4 py-3">
                <p className="font-bold text-sun">
                  {(() => {
                    const at = partAt(stepTurn, stepMode.i);
                    return `${at.heading ? `${at.heading} · ` : ""}Step ${at.n} of ${at.of}`;
                  })()}
                </p>
                <button type="button" className="tap px-3 font-bold text-sun" onClick={() => setStepMode(null)}>Stop</button>
              </div>
              <p className="flex-1 overflow-y-auto break-words px-5 py-4 text-2xl font-bold leading-snug">{stepTurn.steps[stepMode.i]}</p>
              <p className="px-5 pb-2 text-sm text-sun">
                {stepMode.handsFree ? (listening ? "Listening… say “next”, “repeat”, “back” or “stop”." : "Reading…") : "Hands-free is off: tap Next."}
              </p>
              <div className="grid grid-cols-3 gap-2 p-3 safe-bottom">
                <button type="button" className="tap border-2 border-white font-bold" onClick={() => setStepMode((s) => (s ? { ...s, i: Math.max(0, s.i - 1) } : s))}>
                  Back
                </button>
                <button type="button" className="tap border-2 border-white font-bold" onClick={() => setStepMode((s) => (s ? { ...s } : s))}>
                  Repeat
                </button>
                <button
                  type="button"
                  className="tap bg-sun font-bold text-ink"
                  data-testid="ai-step-next"
                  onClick={() => setStepMode((s) => (s ? (s.i + 1 < stepTurn.steps!.length ? { ...s, i: s.i + 1 } : null) : s))}
                >
                  {stepMode.i + 1 < stepTurn.steps.length ? "Next" : "Done"}
                </button>
              </div>
              {voice && (
                <button type="button" className="mx-3 mb-3 tap border border-white/40 text-sm" onClick={() => setStepMode((s) => (s ? { ...s, handsFree: !s.handsFree } : s))}>
                  {stepMode.handsFree ? "Turn hands-free off" : "Turn hands-free on (say “next”)"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
