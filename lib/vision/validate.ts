import type { ParsedItem } from "@/lib/parse/notes";

const KEY = /^[a-z][a-z0-9.]{0,48}$/i;

function confidence(value: unknown): ParsedItem["confidence"] {
  if (value === "low" || value === "medium" || value === "high") return value;
  return "medium";
}

function norm(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Keep only fields the model quoted from the notes. Anything else is dropped. */
export function validateNoteFields(raw: string, sourceText: string): ParsedItem[] {
  let parsed: { fields?: unknown };
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim()) as { fields?: unknown };
  } catch {
    return [];
  }
  if (!Array.isArray(parsed.fields)) return [];
  const source = norm(sourceText);
  const out: ParsedItem[] = [];
  const seen = new Set<string>();
  for (const item of parsed.fields) {
    if (!item || typeof item !== "object") continue;
    const row = item as { key?: unknown; value?: unknown; confidence?: unknown; excerpt?: unknown };
    const key = typeof row.key === "string" ? row.key.trim() : "";
    const value = typeof row.value === "string" || typeof row.value === "number" ? String(row.value).trim() : "";
    const excerpt = typeof row.excerpt === "string" ? row.excerpt.trim() : "";
    if (!KEY.test(key) || !value || value.length > 160 || seen.has(key)) continue;
    if (!excerpt || excerpt.length > 240 || !source.includes(norm(excerpt))) continue;
    if (!norm(excerpt).includes(norm(value)) && !source.includes(norm(value))) continue;
    seen.add(key);
    out.push({ key, value, excerpt, confidence: confidence(row.confidence) });
  }
  return out;
}
