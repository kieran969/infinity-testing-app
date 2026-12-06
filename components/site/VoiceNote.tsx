"use client";

import { useRef, useState } from "react";
import { record, releaseMic, transcribeClip, type Recording } from "@/lib/client/voice";
import { useOnline } from "@/lib/client/site";

/** Tap to record a voice note; it comes back as text (server transcription, audio not kept). Needs signal. */
export function VoiceNote({ onText, testId = "voice-note", compact = false }: { onText: (t: string) => void; testId?: string; compact?: boolean }) {
  const online = useOnline();
  const [state, setState] = useState<"idle" | "rec" | "busy">("idle");
  const [err, setErr] = useState("");
  const rec = useRef<Recording | null>(null);
  return (
    <div>
      <button
        type="button"
        data-testid={testId}
        disabled={!online || state === "busy"}
        aria-label="Voice note"
        className={`tap ${compact ? "w-12 h-full text-xl" : "w-full"} font-bold border-2 border-ink ${state === "rec" ? "bg-danger text-white" : "bg-white"} disabled:opacity-50`}
        onClick={async () => {
          if (state === "rec") return rec.current?.stop();
          setErr("");
          try {
            rec.current = await record({ maxMs: 60_000, autoStop: true, noSpeechMs: 8_000 });
            setState("rec");
            const blob = await rec.current.done;
            releaseMic();
            if (!blob) return (setState("idle"), setErr("Didn't hear anything."));
            setState("busy");
            const text = (await transcribeClip(blob)).trim();
            setState("idle");
            if (text) onText(text);
            else setErr("Didn't catch that. Type it instead.");
          } catch (e) {
            setState("idle");
            releaseMic();
            setErr(e instanceof Error ? e.message : "Microphone not available.");
          }
        }}
      >
        {compact
          ? state === "rec" ? "■" : state === "busy" ? "…" : "🎙"
          : !online ? "🎙 Voice needs signal: type it" : state === "rec" ? "■ Stop recording" : state === "busy" ? "Writing it out…" : "🎙 Voice note"}
      </button>
      {err && <p className="text-xs text-danger mt-1">{err}</p>}
    </div>
  );
}
