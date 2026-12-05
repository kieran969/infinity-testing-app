import { readEnv } from "@/lib/env";

/** Words the transcriber should spell our way. */
export const VOCAB =
  "Infinity Electrical and Solar, NOC, ESC, eNotice, GreenDeal, STC, RRN, Synergy, Western Power, ServiceM8, Programmed, Loc8, Take 5, RMA, Fronius, GoodWe, Sungrow, SolarEdge, Enphase, Solis, Tesla Powerwall, BYD, Alpha ESS, Sigenergy, inverter, isolator, Voc, Isc, insulation resistance, switchboard.";

function keyOrThrow(): string {
  const key = readEnv("OPENAI_API_KEY");
  if (!key) throw Object.assign(new Error("Voice needs an OpenAI key on the server."), { status: 503 });
  return key;
}

const EXT: Record<string, string> = { "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav" };

/** Speech to text with OpenAI (gpt-4o-mini-transcribe, falls back to whisper-1). */
export async function transcribe(audio: Blob, fetchImpl: typeof fetch = fetch): Promise<string> {
  const key = keyOrThrow();
  const mime = (audio.type || "audio/webm").split(";")[0].toLowerCase();
  const name = `speech.${EXT[mime] || "webm"}`;
  for (const model of [readEnv("OPENAI_TRANSCRIBE_MODEL") || "gpt-4o-mini-transcribe", "whisper-1"]) {
    const form = new FormData();
    form.append("file", new File([audio], name, { type: mime }));
    form.append("model", model);
    form.append("language", "en");
    form.append("prompt", VOCAB);
    form.append("response_format", "json");
    const res = await fetchImpl("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form });
    if (res.ok) return String(((await res.json()) as { text?: string }).text || "").trim();
    if (res.status !== 400 && res.status !== 404) break;
  }
  throw Object.assign(new Error("Could not hear that. Try again or type it."), { status: 502 });
}

/** Text to speech (mp3) with OpenAI TTS. The phone falls back to its own voice if this fails. */
export async function speech(text: string, fetchImpl: typeof fetch = fetch): Promise<ArrayBuffer> {
  const key = keyOrThrow();
  const res = await fetchImpl("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: readEnv("OPENAI_TTS_MODEL") || "gpt-4o-mini-tts",
      voice: "coral",
      input: text,
      instructions: "Clear, calm Australian workplace tone. Read step numbers and deadlines clearly.",
      response_format: "mp3",
    }),
  });
  if (!res.ok) throw Object.assign(new Error("Read-aloud is not available just now."), { status: 502 });
  return res.arrayBuffer();
}

/** Speakable text: drops markdown marks and odd symbols. */
export function speakable(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "the website")
    .replace(/\b[\w-]+\.md\b/g, "the handbook")
    .replace(/[*_`#>|]/g, " ")
    .replace(/\bNOC\b/g, "N O C")
    .replace(/\bESC\b/g, "E S C")
    .replace(/→|->/g, " then ")
    .replace(/\s+/g, " ")
    .trim();
}
