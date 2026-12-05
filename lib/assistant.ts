import { GUIDANCE_DISCLAIMER } from "@/config/theme";
import { readEnv } from "@/lib/env";
import { flattenFields, sectionsFor } from "@/lib/sheets/load";
import { dynamicLimits, limitText } from "@/lib/sheets/derive";
import { fieldWarning, issuesForDraft } from "@/lib/sheets/validate";
import type { FieldValue } from "@/lib/sheets/types";

export type AssistantFlag = {
  id: string;
  label: string;
  reason: string;
  recheck: string;
};

export type AssistantTurn = { role: "user" | "assistant"; content: string };

export type AssistantRequest = {
  intent: "check" | "how" | "chat";
  templateId: string;
  sectionId?: string;
  values: Record<string, FieldValue>;
  job?: { jobNumber?: string; address?: string; clientName?: string };
  messages?: AssistantTurn[];
};

const hits = new Map<string, number[]>();

export function rateLimit(key: string, now = Date.now(), max = 12, windowMs = 10 * 60 * 1000): boolean {
  const recent = (hits.get(key) || []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export function resetRateLimit(): void {
  hits.clear();
}

export function readingLines(templateId: string, values: Record<string, FieldValue>) {
  return flattenFields(templateId, values)
    .map((flat) => {
      const value = values[flat.id];
      const raw = (value?.value || "").trim();
      if (!raw) return null;
      const expectedId = flat.field.expectedField
        ? flat.repeatIndex
          ? `s${flat.repeatIndex}.${flat.field.expectedField}`
          : flat.field.expectedField
        : "";
      const warning = fieldWarning(flat.field, flat.id, raw, values, expectedId ? values[expectedId]?.value : undefined);
      const limits = flat.field.type === "number" ? limitText(dynamicLimits(flat.id, values), flat.field.unit) : "";
      const src = value?.source;
      const origin =
        src && ["photo", "document", "datasheet", "calculated"].includes(src.kind) ? `${src.label}${value?.confirmed ? ", confirmed" : ""}` : "";
      const shown = raw === "na" ? `N/A (${value?.naReason || "no reason"})` : `${raw}${flat.field.unit ? " " + flat.field.unit : ""}`;
      const label = flat.repeatIndex ? `${flat.section.repeat?.label || "Item"} ${flat.repeatIndex} — ${flat.field.label}` : flat.field.label;
      return { id: flat.id, label, value: shown.slice(0, 180), warning, ...(limits ? { expected: limits } : {}), ...(origin ? { source: origin } : {}) };
    })
    .filter((row): row is { id: string; label: string; value: string; warning: string | null; expected?: string; source?: string } => !!row);
}

export function guidanceText(templateId: string, sectionId?: string): string {
  const section = sectionsFor(templateId).find((item) => item.id === sectionId);
  if (!section) return "";
  return section.fields
    .map((field) => {
      const guidance = field.guidance;
      if (!guidance) return "";
      return [
        field.label,
        guidance.instrument ? `Instrument: ${guidance.instrument}` : "",
        ...guidance.steps,
        guidance.connect ? `Connect: ${guidance.connect}` : "",
        guidance.safety ? `Safety: ${guidance.safety}` : "",
        guidance.acceptable ? `Acceptable: ${guidance.acceptable}` : "",
        guidance.clause,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

export function parseAssistant(raw: string, allowed: Set<string>): { reply: string; flags: AssistantFlag[] } {
  let parsed: { reply?: unknown; flags?: unknown };
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim()) as { reply?: unknown; flags?: unknown };
  } catch {
    return { reply: "I could not read a result. Try again.", flags: [] };
  }
  const reply = typeof parsed.reply === "string" && parsed.reply.trim() ? parsed.reply.trim().slice(0, 4000) : "No explanation returned.";
  const flags: AssistantFlag[] = [];
  if (Array.isArray(parsed.flags)) {
    for (const item of parsed.flags) {
      if (!item || typeof item !== "object") continue;
      const row = item as { id?: unknown; label?: unknown; reason?: unknown; recheck?: unknown };
      const id = typeof row.id === "string" ? row.id : "";
      if (!allowed.has(id)) continue;
      const reason = typeof row.reason === "string" ? row.reason.trim().slice(0, 400) : "";
      const recheck = typeof row.recheck === "string" ? row.recheck.trim().slice(0, 400) : "";
      if (!reason) continue;
      flags.push({
        id,
        label: typeof row.label === "string" ? row.label.slice(0, 120) : id,
        reason,
        recheck,
      });
    }
  }
  return { reply, flags };
}

export async function runAssistant(input: AssistantRequest, fetchImpl: typeof fetch = fetch): Promise<{ reply: string; flags: AssistantFlag[] }> {
  const key = readEnv("OPENAI_API_KEY");
  if (!key) {
    const error = new Error("AI needs an OpenAI key on the server.");
    (error as Error & { status: number }).status = 503;
    throw error;
  }
  const readings = readingLines(input.templateId, input.values);
  const allowed = new Set(flattenFields(input.templateId, input.values).map((flat) => flat.id));
  const rules = issuesForDraft({ templateId: input.templateId, values: input.values, signage: {} }, "none")
    .filter((issue) => issue.kind === "warning")
    .map((issue) => `${issue.label}: ${issue.message}`);
  const guidance = guidanceText(input.templateId, input.sectionId);
  const system = [
    "You help a licensed electrician commissioning solar and batteries in Western Australia.",
    "Standards in view: AS/NZS 3000, AS/NZS 3008, AS/NZS 5033, AS/NZS 4777.1, AS/NZS 4777.2, AS/NZS 5139, AS/NZS 3017, and WA network practice.",
    GUIDANCE_DISCLAIMER,
    "Never change, invent, or overwrite a recorded result. Range warnings supplied to you are the source of truth for out-of-range numbers.",
    "Each reading may carry 'expected' (limits calculated from the data plates: expected string Voc ±5%, 1.25 × Isc, inverter max DC V, MPPT window, battery voltage window) and 'source' (where a pre-filled value came from). Compare measured readings with the expected values. Values marked 'Calculated from data plate' are calculations, not measurements.",
    "Return JSON only: {\"reply\":\"plain English\",\"flags\":[{\"id\":\"field id\",\"label\":\"name\",\"reason\":\"why it looks wrong\",\"recheck\":\"what to do again\"}]}",
    "flags only for readings that are unacceptable or suspicious. Use only ids from the readings list. If nothing is wrong, flags is empty.",
    "For how-to answers, follow the app guidance below, include the safety line, and say this is guidance.",
  ].join("\n");
  const payload = {
    intent: input.intent,
    job: input.job || {},
    sectionId: input.sectionId || "",
    guidance: guidance.slice(0, 6000),
    ruleWarnings: rules,
    readings: readings.slice(0, 80),
    question: (input.messages || []).slice(-6).map((turn) => `${turn.role}: ${turn.content.slice(0, 500)}`),
  };
  const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: readEnv("OPENAI_VISION_MODEL") || "gpt-4.1-mini",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify(payload) },
      ],
    }),
  });
  if (!res.ok) {
    const error = new Error("The assistant could not answer just now.");
    (error as Error & { status: number }).status = 502;
    throw error;
  }
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return parseAssistant(body.choices?.[0]?.message?.content || "{}", allowed);
}
