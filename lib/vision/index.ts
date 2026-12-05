import { readEnv } from "@/lib/env";
import { visionMode, type VisionMode } from "@/lib/mode";
import type { ParsedItem } from "@/lib/parse/notes";
import type { SignageAiResult, SignageSectionDef, StickerDef } from "@/lib/sheets/types";
import { mockNameplate, mockSignage } from "./mock";
import { validateNoteFields } from "./validate";

const ALLOWED = new Set([
  "inverterMake", "inverterModel", "inverterSerial", "inverterKw", "inverterKva", "inverterPhases",
  "batteryMake", "batteryModel", "batterySerial", "batteryKwh", "batteryVoltage", "chemistry",
  "panelMake", "panelModel", "panelWp", "panelVoc", "panelIsc", "panelVmp", "panelImp",
  "meterNumber",
]);

export type VisionImage = {
  attachmentId?: string;
  plateSlot?: string;
  mediaType: string;
  base64: string;
  name?: string;
};

function stripFence(text: string): string {
  return text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
}

async function openaiJson(prompt: string, images: { mediaType: string; base64: string }[]): Promise<string> {
  const key = readEnv("OPENAI_API_KEY");
  if (!key) throw new Error("OPENAI_API_KEY is not set.");
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: readEnv("OPENAI_VISION_MODEL") || "gpt-4.1-mini",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...images.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
            })),
          ],
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI vision failed (${res.status}).`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return body.choices?.[0]?.message?.content || "{}";
}

async function anthropicJson(prompt: string, images: { mediaType: string; base64: string }[]): Promise<string> {
  const key = readEnv("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set.");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: readEnv("ANTHROPIC_VISION_MODEL") || "claude-sonnet-4-5",
      max_tokens: 2500,
      messages: [
        {
          role: "user",
          content: [
            ...images.map((img) => ({
              type: "image",
              source: { type: "base64", media_type: img.mediaType, data: img.base64 },
            })),
            { type: "text", text: prompt },
          ],
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic vision failed (${res.status}).`);
  const body = (await res.json()) as { content?: { type: string; text?: string }[] };
  return body.content?.find((c) => c.type === "text")?.text || "{}";
}

async function complete(prompt: string, images: { mediaType: string; base64: string }[], mode: VisionMode): Promise<string> {
  if (mode === "openai") return openaiJson(prompt, images);
  if (mode === "anthropic") return anthropicJson(prompt, images);
  throw new Error("No live vision provider.");
}

const NOTE_PROMPT = `You extract commissioning facts from a solar electrician's job notes. Return JSON only:
{"fields":[{"key":"nmi","value":"8001122334","confidence":"high","excerpt":"exact phrase copied from the notes"}]}
Rules: never guess and never calculate. Omit a fact that is not written. excerpt must be copied from the notes and must contain the value. confidence is high only when the note states it plainly. Numbers have no units. inverterPhases is "1" or "3". Use keys such as nmi, meterNumber, panelQty, panelMake, panelModel, panelWp, stringCount, inverterMake, inverterModel, inverterKw, inverterPhases, batteryMake, batteryModel, batteryKwh, exportSetKw, installerName, installerLicence, cecNumber, firmware, region, socPercent, and labelled test readings like s1.vocMeasured.`;

export async function readJobNotes(text: string): Promise<ParsedItem[]> {
  const mode = visionMode();
  if ((mode !== "openai" && mode !== "anthropic") || !text.trim()) return [];
  try {
    const raw = await complete(`${NOTE_PROMPT}\n\nNotes:\n${text.slice(0, 12000)}`, [], mode);
    return validateNoteFields(raw, text);
  } catch {
    return [];
  }
}

export async function readNameplates(images: VisionImage[]): Promise<(ParsedItem & { attachmentId?: string; plateSlot?: string })[]> {
  const mode = visionMode();
  if (mode === "none" || images.length === 0) return [];
  if (mode === "mock") {
    return images.flatMap((img) => mockNameplate(img.attachmentId, img.plateSlot || ""));
  }
  const prompt = `You read electrical nameplates for a solar commissioning sheet. Return JSON only:
{"fields":[{"key":"inverterSerial","value":"string","confidence":"high|medium|low","excerpt":"the text you can see"}]}
Allowed keys: ${[...ALLOWED].join(", ")}.
Rules: never guess. If a value is not clearly visible, omit it. confidence high only when the characters are sharp. excerpt is the text on the plate, short. inverterPhases is "1" or "3". Numbers are digits only, no units.`;
  const usable = images.filter((img) => img.base64).slice(0, 6);
  if (usable.length === 0) return [];
  const raw = stripFence(await complete(prompt, usable, mode));
  const parsed = JSON.parse(raw) as { fields?: { key?: string; value?: string | null; confidence?: string; excerpt?: string }[] };
  const slot = usable[0]?.plateSlot;
  const attachmentId = usable.length === 1 ? usable[0].attachmentId : undefined;
  return (parsed.fields || [])
    .filter((f) => f.key && ALLOWED.has(f.key) && f.value && String(f.value).trim())
    .map((f) => ({
      key: f.key as string,
      value: String(f.value).trim(),
      excerpt: f.excerpt || "Read from photo",
      confidence: f.confidence === "low" || f.confidence === "medium" ? f.confidence : "high",
      attachmentId,
      plateSlot: slot,
    }));
}

export async function checkSignage(section: SignageSectionDef, images: VisionImage[]): Promise<{ ai?: SignageAiResult; fallbackManual: boolean; message?: string }> {
  const mode = visionMode();
  const stickers: StickerDef[] = section.stickers;
  if (mode === "none") return { fallbackManual: true, message: "No vision key set. Confirm this area manually." };
  if (images.length === 0) return { fallbackManual: false, message: "Add a photo of this area, or mark it N/A." };
  if (mode === "mock") {
    const ai = mockSignage(section.id, images.map((i) => i.attachmentId || ""), section.sampleAttachmentId);
    if (!ai) {
      return {
        fallbackManual: true,
        message: "Mock vision only recognises the sample job photos. Confirm this area manually, or set a vision API key.",
      };
    }
    const known = new Set(stickers.map((s) => s.id));
    return { fallbackManual: false, ai: { ...ai, items: ai.items.filter((item) => known.has(item.id)) } };
  }
  const prompt = `You check photos of installed solar/battery labels. Return JSON only:
{"overall":"correct|needs_attention","summary":"one sentence","items":[{"id":"sticker id","status":"present|missing|wrong|illegible|not_visible","reason":"what you see"}]}
Required stickers:
${stickers.map((s) => `- ${s.id}: "${s.wording}" at ${s.where}`).join("\n")}
Rules: use only these ids. present means the wording is legible and it is the right sign for that location. wrong means a sign is there but the wording or type does not match. illegible means a sign is there but cannot be read. missing means you can see the location and the sign is absent. not_visible means the photo does not show that location. Do not invent signs. overall is correct only if every item is present.`;
  const raw = stripFence(await complete(prompt, images.filter((i) => i.base64).slice(0, 4), mode));
  const parsed = JSON.parse(raw) as { overall?: string; summary?: string; items?: { id?: string; status?: string; reason?: string }[] };
  const allowedStatus = new Set(["present", "missing", "wrong", "illegible", "not_visible"]);
  const items = stickers.map((sticker) => {
    const found = (parsed.items || []).find((item) => item.id === sticker.id);
    const status = found && allowedStatus.has(found.status || "") ? (found.status as SignageAiResult["items"][number]["status"]) : "not_visible";
    return { id: sticker.id, status, reason: found?.reason || "Not reported by the vision check." };
  });
  const overall = items.every((item) => item.status === "present") ? "correct" : "needs_attention";
  return {
    fallbackManual: false,
    ai: {
      overall,
      summary: parsed.summary || (overall === "correct" ? "Required labels look correct." : "One or more labels need attention."),
      items,
      provider: mode === "openai" ? "openai" : "anthropic",
    },
  };
}
