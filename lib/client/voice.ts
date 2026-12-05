"use client";

/**
 * Voice helpers for the AI panel. Works in an iOS home-screen PWA: MediaRecorder (audio/mp4 on iOS, webm elsewhere),
 * one shared <audio> element unlocked on the first tap (iOS only plays audio started from a tap), and the phone's own
 * speechSynthesis voice as the fallback when the server read-aloud fails.
 */

let stream: MediaStream | null = null;
let player: HTMLAudioElement | null = null;
let ctx: AudioContext | null = null;

/** 0.05 s of silence as a WAV data URL (played on the first tap to unlock audio on iOS). */
const SILENT = (() => {
  const n = 400;
  const b = new Uint8Array(44 + n);
  const v = new DataView(b.buffer);
  const w = (o: number, t: string) => [...t].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  w(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  w(36, "data");
  v.setUint32(40, n, true);
  b.fill(128, 44);
  let bin = "";
  b.forEach((x) => (bin += String.fromCharCode(x)));
  return `data:audio/wav;base64,${typeof btoa === "function" ? btoa(bin) : ""}`;
})();

/** Call inside a tap handler before any awaited audio: lets later playback start on iOS. */
export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  if (!player) {
    player = new Audio();
    player.setAttribute("playsinline", "true");
  }
  if (!player.src || player.src === SILENT) {
    player.src = SILENT;
    player.play().catch(() => undefined);
  }
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC && !ctx) ctx = new AC();
    void ctx?.resume();
  } catch {
    /* no Web Audio */
  }
}

export function voiceSupported(): boolean {
  return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

function pickMime(): string {
  for (const m of ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}

async function micStream(): Promise<MediaStream> {
  if (stream && stream.getAudioTracks().some((t) => t.readyState === "live")) return stream;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  return stream;
}

/** Releases the microphone (the iOS orange dot goes away). */
export function releaseMic(): void {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

export type Recording = { stop: () => void; done: Promise<Blob | null> };

/**
 * Records until stop(), maxMs, or (with autoStop) about 1.2 s of quiet after speech. Resolves null when nobody spoke
 * (autoStop) so hands-free mode does not send silent clips.
 */
export async function record(opts: { maxMs?: number; autoStop?: boolean; noSpeechMs?: number } = {}): Promise<Recording> {
  const s = await micStream();
  const mime = pickMime();
  const rec = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
  const parts: BlobPart[] = [];
  let spoke = !opts.autoStop;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let raf = 0;
  const stop = () => {
    if (rec.state !== "inactive") rec.stop();
  };
  const done = new Promise<Blob | null>((resolve) => {
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = () => {
      if (timer) clearTimeout(timer);
      cancelAnimationFrame(raf);
      resolve(spoke && parts.length ? new Blob(parts, { type: (rec.mimeType || mime || "audio/webm").split(";")[0] }) : null);
    };
  });
  rec.start(250);
  timer = setTimeout(stop, opts.maxMs ?? 30_000);
  if (opts.autoStop && ctx) {
    // Simple voice detection: loud frames mark speech; ~1.2 s of quiet after speech stops the clip.
    const src = ctx.createMediaStreamSource(s);
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let quietSince = performance.now();
    const started = performance.now();
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      const now = performance.now();
      if (peak > 18) {
        spoke = true;
        quietSince = now;
      } else if (spoke && now - quietSince > 1200) return stop();
      else if (!spoke && now - started > (opts.noSpeechMs ?? 8000)) return stop();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  } else if (opts.autoStop) spoke = true;
  return { stop, done };
}

export async function transcribeClip(blob: Blob): Promise<string> {
  const form = new FormData();
  form.append("audio", blob, `clip.${blob.type.includes("mp4") ? "m4a" : "webm"}`);
  const res = await fetch("/api/assistant/transcribe", { method: "POST", body: form });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok) throw new Error(data.error || "Could not hear that.");
  return data.text || "";
}

let speaking: { cancel: () => void } | null = null;

export function stopSpeaking(): void {
  speaking?.cancel();
  speaking = null;
}

/** Reads text aloud (server voice, else the phone's voice). Resolves when finished or stopped. */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  let cancelled = false;
  const token: { cancel: () => void } = {
    cancel: () => {
      cancelled = true;
    },
  };
  speaking = token;
  try {
    const res = await fetch("/api/assistant/speech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    if (!res.ok) throw new Error("tts");
    const url = URL.createObjectURL(await res.blob());
    if (cancelled) return;
    if (!player) unlockAudio();
    const p = player!;
    await new Promise<void>((resolve, reject) => {
      token.cancel = () => {
        cancelled = true;
        p.pause();
        resolve();
      };
      p.onended = () => resolve();
      p.onerror = () => reject(new Error("play"));
      p.src = url;
      p.play().catch(reject);
    });
    URL.revokeObjectURL(url);
  } catch {
    if (cancelled || typeof speechSynthesis === "undefined") return;
    await new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(text.replace(/https?:\/\/\S+/g, "the website").replace(/[*_`#>|]/g, " "));
      u.lang = "en-AU";
      u.onend = () => resolve();
      u.onerror = () => resolve();
      token.cancel = () => {
        speechSynthesis.cancel();
        resolve();
      };
      speechSynthesis.speak(u);
    });
  } finally {
    if (speaking === token) speaking = null;
  }
}

/** "next", "repeat", "back", "stop" from a short spoken clip. */
export function stepCommand(text: string): "next" | "repeat" | "back" | "stop" | null {
  const t = text.toLowerCase();
  if (/\b(stop|cancel|finish|exit|quit)\b/.test(t)) return "stop";
  if (/\b(back|previous|go back)\b/.test(t)) return "back";
  if (/\b(repeat|again|say that|what)\b/.test(t)) return "repeat";
  if (/\b(next|done|ok(ay)?|go on|continue|yep|yes)\b/.test(t)) return "next";
  return null;
}
