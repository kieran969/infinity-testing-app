"use client";

import { useState } from "react";
import type { AssistantFlag, AssistantTurn } from "@/lib/assistant";
import type { FieldValue } from "@/lib/sheets/types";

type Props = {
  templateId?: string;
  sectionId?: string;
  sectionTitle?: string;
  values: Record<string, FieldValue>;
  job?: { jobNumber?: string; address?: string; clientName?: string };
  onFocus: (id: string) => void;
  onReview: (summary: string) => void;
};

export function AssistantChat(props: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [flags, setFlags] = useState<AssistantFlag[]>([]);
  const [draft, setDraft] = useState("");

  async function ask(intent: "check" | "how" | "chat", text?: string) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setError("AI needs signal");
      setOpen(true);
      return;
    }
    const nextTurns = text ? [...turns, { role: "user" as const, content: text }] : turns;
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
          messages: nextTurns,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI needs signal");
      setTurns((current) => [...current, { role: "assistant", content: data.reply }]);
      setFlags(data.flags || []);
      if (intent === "check" && data.reply) props.onReview(data.reply);
    } catch (err) {
      setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "AI needs signal");
    } finally {
      setBusy(false);
    }
  }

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
              <p className="text-xs text-sun">Guidance only. It does not change your results.</p>
            </div>
            <button type="button" className="tap px-3 font-bold text-sun" onClick={() => setOpen(false)}>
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
              <button
                type="button"
                className="tap shrink-0 border-2 border-ink px-3 font-bold"
                disabled={busy}
                onClick={() => ask("how", `How do I do this step? ${props.sectionTitle || ""}`)}
              >
                How do I do this?
              </button>
            )}
            <button
              type="button"
              className="tap shrink-0 border-2 border-ink px-3 font-bold"
              data-testid="ai-stickers"
              disabled={busy}
              onClick={() => ask("chat", "What stickers go where on this job?")}
            >
              What stickers go where?
            </button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4">
            {turns.map((turn, index) => (
              <p key={index} className={`whitespace-pre-wrap p-3 text-sm ${turn.role === "assistant" ? "bg-white border border-line" : "bg-ink text-white"}`}>
                {turn.content}
              </p>
            ))}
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
            <input className="tap flex-1 border-2 border-ink px-3" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={props.job?.jobNumber ? `Ask about job ${props.job.jobNumber}` : "Ask anything about the job or the rules"} />
            <button className="tap bg-ink px-4 font-bold text-sun" type="submit" disabled={busy}>
              Send
            </button>
          </form>
        </div>
      )}
    </>
  );
}
