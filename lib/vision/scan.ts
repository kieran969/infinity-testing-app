import { readEnv } from "@/lib/env";

/** Reads plate photos and equipment documents already on a ServiceM8 job. OpenAI only (gpt-4.1-mini by default). */

export type PlateKind = "inverter" | "battery" | "panel";
export type PhotoIn = { attachmentId: string; dataUrl: string; name?: string };
export type PhotoClass = {
  attachmentId: string;
  kind: PlateKind | "other";
  legible: boolean;
  what: string;
  /** Rough plate position, fractions of the photo [left, top, right, bottom]; the phone crops this from the full-size photo. */
  box?: [number, number, number, number];
};
export type ScanField = {
  key: string;
  value: string;
  confidence: "high" | "medium" | "low";
  excerpt: string;
  attachmentId?: string;
  plateSlot?: PlateKind;
  kind: "photo" | "document";
  documentName?: string;
};

export const PLATE_KEYS: Record<PlateKind, string[]> = {
  inverter: [
    "inverterMake", "inverterModel", "inverterSerial", "inverterKw", "inverterKva", "inverterPhases", "inverterRatedAcA",
    "inverterMaxDcV", "inverterMpptCount", "inverterMpptMinV", "inverterMpptMaxV", "inverterMaxInputA", "inverterMaxIscA", "inverterBackupRating",
  ],
  battery: [
    "batteryMake", "batteryModel", "batterySerial", "batteryKwh", "batteryVoltage", "batteryVoltageMin", "batteryVoltageMax",
    "batteryMaxChargeA", "batteryMaxDischargeA", "chemistry",
  ],
  panel: ["panelMake", "panelModel", "panelWp", "panelVoc", "panelIsc", "panelVmp", "panelImp", "panelVocTempCoeff"],
};

const SUPPORTED = /^data:image\/(jpeg|png|webp|gif);base64,/i;
const MAX_PHOTOS = 20;
const MAX_PER_PLATE = 3;

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail: "low" | "high" } } | { type: "file"; file: { filename: string; file_data: string } };

async function openai(parts: Part[], fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const key = readEnv("OPENAI_API_KEY");
  if (!key) throw Object.assign(new Error("Photo reading needs an OpenAI key on the server."), { status: 503 });
  const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: readEnv("OPENAI_VISION_MODEL") || "gpt-4.1-mini",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: parts }],
    }),
  });
  if (!res.ok) throw Object.assign(new Error(`OpenAI failed (${res.status}).`), { status: 502 });
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = (body.choices?.[0]?.message?.content || "{}").replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const CLASSIFY_PROMPT = `You sort photos from a solar/battery installation job. Each photo is preceded by its label "Photo N". Use that N as "i".
For EVERY photo say whether it shows an equipment DATA PLATE: a printed rating label / nameplate with a table of technical specifications (model, serial, rated power, voltages, currents), usually a white or silver sticker on the side of the unit.
Return JSON only: {"photos":[{"i":0,"plate":true,"kind":"inverter|battery|panel|other","legible":true,"box":[0.1,0.2,0.6,0.7],"what":"few words"}]}
box (only when plate is true) is the label's position as fractions of the photo width/height: [left, top, right, bottom]. Make it generous rather than tight.
plate is false for photos of whole equipment from the front, roofs and arrays, isolators, switchboards, meters, test instruments, warning or shutdown stickers, displays, documents and screenshots, even when a brand name is visible.
kind (only when plate is true): inverter for an inverter rating label, battery for a battery module/system rating label, panel for a PV module label (Pmax, Voc, Isc). Otherwise "other".
legible is true only if the specification values could be read in a sharper copy of the photo.`;

function slotPrompt(kind: PlateKind): string {
  const keys = PLATE_KEYS[kind];
  const template = Object.fromEntries(keys.map((k) => [k, null]));
  return `You read ${kind} data plate photos for a WA solar commissioning sheet. Read ONLY what is printed. Never guess, never calculate, never use general knowledge about the model.
Each photo is preceded by its label "Photo N"; "image" is that N.
Return JSON only, with EVERY key below present: {"fields":${JSON.stringify(template)}}
Each value is either null (not printed) or {"value":"text","confidence":"high|medium|low","image":0,"excerpt":"the printed text"}.
Go through the label row by row and fill every key that is printed.
Rules:
- Serial is printed after "S/N", "SN" or "Serial No." (often beside a barcode or QR code). Never use a monitoring / Wi-Fi / dongle / registry / MAC / check-code number as the serial.
- Copy make, model and serial character for character from the label: the model is exactly the text after "Model" / "Type" (check 1/7, 0/O, 5/S, B/8 carefully). make is the brand on the label. excerpt is the printed text the value came from.
- Numbers are digits only, no units, with every decimal exactly as printed ("16.5A" is 16.5, "8.5A" is 8.5; never round).
- inverterKw and inverterKva are in kW / kVA: convert "5000W" to 5 and "5500VA" to 5.5. batteryKwh in kWh.
- Values given per MPPT like "2×11A" are per input: inverterMaxInputA is 11 and inverterMpptCount is 2. Never add them up. inverterMaxIscA is the PV short-circuit (Isc PV / absolute maximum) current per input.
- inverterRatedAcA is the rated / max continuous AC output current. inverterPhases is "1" (L/N/PE, 230 V) or "3" (3/N/PE, 400 V).
- For a voltage range like "140-950V" (MPPT / MPP voltage range, battery voltage range) use the Min and Max keys. panelVocTempCoeff is the Voc temperature coefficient in %/°C (negative).
- A battery INVERTER label (not the battery module itself): fill only batteryMake, batteryVoltageMin/Max from the battery voltage range, batteryMaxChargeA / batteryMaxDischargeA, and chemistry. Leave batteryModel and batterySerial null.
- Ignore handwritten signs, warning stickers and anything written by hand.
- If two photos disagree, use the sharper one and set confidence medium. confidence high only when the characters are sharp. If no photo is a data plate, every value is null.`;
}


const NUMERIC = new Set([
  "inverterKw", "inverterKva", "inverterRatedAcA", "inverterMaxDcV", "inverterMpptCount", "inverterMpptMinV", "inverterMpptMaxV", "inverterMaxInputA", "inverterMaxIscA",
  "batteryKwh", "batteryVoltage", "batteryVoltageMin", "batteryVoltageMax", "batteryMaxChargeA", "batteryMaxDischargeA",
  "panelWp", "panelVoc", "panelIsc", "panelVmp", "panelImp", "panelVocTempCoeff",
]);

export function cleanValue(key: string, value: unknown): string {
  let v = String(value ?? "").trim();
  if (!v) return "";
  if (NUMERIC.has(key)) {
    const per = v.match(/^\D*\d+\s*[x×]\s*(\d+(?:[.,]\d+)?)/i);
    if (per) v = per[1];
    const m = v.replace(/(\d),(\d{3})(?!\d)/g, "$1$2").replace(/(\d),(\d)/g, "$1.$2").replace(/\u2212/g, "-").match(/-?\d+(\.\d+)?/);
    v = m ? m[0] : "";
  }
  if (key === "inverterPhases") v = /3|three/i.test(v) ? "3" : /1|single/i.test(v) ? "1" : "";
  return v.slice(0, 80);
}

function labelled(photos: PhotoIn[], detail: "low" | "high"): Part[] {
  return photos.flatMap((p, i): Part[] => [
    { type: "text", text: `Photo ${i}` },
    { type: "image_url", image_url: { url: p.dataUrl, detail } },
  ]);
}

/** Step 1: which photos are data plates. One low-detail call for up to 20 photos. */
export async function classifyPhotos(photos: PhotoIn[], fetchImpl: typeof fetch = fetch): Promise<{ classes: PhotoClass[]; skipped: number }> {
  const usable = photos.filter((p) => SUPPORTED.test(p.dataUrl)).slice(0, MAX_PHOTOS);
  const skipped = photos.length - usable.length;
  if (!usable.length) return { classes: [], skipped };
  const raw = (await openai([{ type: "text", text: CLASSIFY_PROMPT }, ...labelled(usable, "low")], fetchImpl)) as {
    photos?: { i?: number; plate?: boolean; kind?: string; legible?: boolean; what?: string }[];
  };
  const classes: PhotoClass[] = usable.map((p, i) => {
    const row = (raw.photos || []).find((r) => r.i === i);
    const kind = row?.plate !== false && (row?.kind === "inverter" || row?.kind === "battery" || row?.kind === "panel") ? row.kind : "other";
    const b = (row as { box?: unknown } | undefined)?.box;
    const box =
      Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number" && n >= 0 && n <= 1) && b[2] > b[0] && b[3] > b[1]
        ? (b as [number, number, number, number])
        : undefined;
    return { attachmentId: p.attachmentId, kind, legible: row?.legible !== false, what: String(row?.what || "").slice(0, 80), ...(kind !== "other" && box ? { box } : {}) };
  });
  return { classes, skipped };
}

const LOCATE_PROMPT = `Each photo (preceded by "Photo N") shows an equipment data plate / rating label. For each, give a TIGHT box around the whole printed label (including the serial number and model line) as fractions of the photo width and height: [left, top, right, bottom].
Return JSON only: {"boxes":[{"i":0,"box":[0.2,0.1,0.5,0.6]}]}`;

/** Optional step between classify and extract: tight label boxes at high detail so the phone can crop the full-size photo. */
export async function locatePlates(photos: PhotoIn[], fetchImpl: typeof fetch = fetch): Promise<Record<string, [number, number, number, number]>> {
  const usable = photos.filter((p) => SUPPORTED.test(p.dataUrl)).slice(0, 6);
  if (!usable.length) return {};
  const raw = (await openai([{ type: "text", text: LOCATE_PROMPT }, ...labelled(usable, "high")], fetchImpl).catch(() => ({}))) as {
    boxes?: { i?: number; box?: unknown }[];
  };
  const out: Record<string, [number, number, number, number]> = {};
  for (const row of raw.boxes || []) {
    const p = typeof row.i === "number" ? usable[row.i] : undefined;
    const b = row.box;
    if (!p || !Array.isArray(b) || b.length !== 4 || !b.every((n) => typeof n === "number" && n >= 0 && n <= 1) || !(b[2] > b[0] && b[3] > b[1])) continue;
    out[p.attachmentId] = b as [number, number, number, number];
  }
  return out;
}

function sanity(key: string, value: string): string {
  const n = Number(value);
  if ((key === "inverterKw" || key === "inverterKva") && n > 100) return String(n / 1000);
  if (key === "batteryKwh" && n > 500) return String(n / 1000);
  return value;
}

/** Step 2: read the plates of one kind (high detail, up to 3 photos, ideally cropped to the label). */
/**
 * Reads the plate twice in parallel and compares: agreeing values keep their confidence, values read only once drop to
 * medium, and disagreeing values are kept as low confidence with both readings shown, so the tech checks the plate.
 */
export async function extractPlate(kind: PlateKind, picks: PhotoIn[], fetchImpl: typeof fetch = fetch): Promise<ScanField[]> {
  const [a, b] = await Promise.all([extractOnce(kind, picks, fetchImpl), extractOnce(kind, picks, fetchImpl)]);
  const same = (x: string, y: string) => x.toLowerCase().replace(/[^a-z0-9.]/g, "") === y.toLowerCase().replace(/[^a-z0-9.]/g, "");
  const keys = [...new Set([...a.map((f) => f.key), ...b.map((f) => f.key)])];
  const out: ScanField[] = [];
  for (const key of keys) {
    const x = a.find((f) => f.key === key);
    const y = b.find((f) => f.key === key);
    if (x && y) {
      if (same(x.value, y.value)) out.push(x.confidence === "high" && y.confidence !== "high" ? y : x);
      else out.push({ ...x, confidence: "low", excerpt: `Two reads disagreed: ${x.value} or ${y.value}. Check the plate. ${x.excerpt}`.slice(0, 160) });
    } else {
      const one = (x || y)!;
      out.push({ ...one, confidence: one.confidence === "high" ? "medium" : one.confidence });
    }
  }
  return out;
}

async function extractOnce(kind: PlateKind, picks: PhotoIn[], fetchImpl: typeof fetch = fetch): Promise<ScanField[]> {
  const usable = picks.filter((p) => SUPPORTED.test(p.dataUrl)).slice(0, MAX_PER_PLATE);
  if (!usable.length) return [];
  type Row = { key?: string; value?: unknown; confidence?: string; image?: number; excerpt?: string };
  const raw = (await openai([{ type: "text", text: slotPrompt(kind) }, ...labelled(usable, "high")], fetchImpl).catch(() => ({}))) as {
    fields?: Row[] | Record<string, Row | string | number | null>;
  };
  const rows: Row[] = Array.isArray(raw.fields)
    ? raw.fields
    : Object.entries(raw.fields || {}).flatMap(([key, v]): Row[] =>
        v == null ? [] : typeof v === "object" ? [{ ...v, key }] : [{ key, value: v, confidence: "medium" }],
      );
  const out = { fields: rows };
  const allowed = new Set(PLATE_KEYS[kind]);
  const seen = new Set<string>();
  const fields: ScanField[] = [];
  for (const f of out.fields || []) {
    if (!f.key || !allowed.has(f.key) || seen.has(f.key)) continue;
    const value = sanity(f.key, cleanValue(f.key, f.value));
    if (!value) continue;
    seen.add(f.key);
    const pick = usable[typeof f.image === "number" && usable[f.image] ? f.image : 0];
    fields.push({
      key: f.key,
      value,
      confidence: f.confidence === "low" || f.confidence === "medium" ? f.confidence : "high",
      excerpt: String(f.excerpt || value).slice(0, 120),
      attachmentId: pick.attachmentId,
      plateSlot: kind,
      kind: "photo",
    });
  }
  // Guards for mistakes seen on real plates (ServiceM8 jobs 4406, 4410). Text values must appear in their own excerpt.
  const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const isBatteryInverter = kind === "battery" && !fields.some((f) => f.key === "batteryModel" || f.key === "batteryKwh");
  return fields.filter((f) => {
    if (/Serial$/.test(f.key) && /monitor|wi-?fi|dongle|regist|mac|check ?code/i.test(f.excerpt)) return false;
    if (f.key === "batterySerial" && isBatteryInverter) return false;
    if (/(Make|Model|Serial)$/.test(f.key) && !squash(f.excerpt).includes(squash(f.value))) return false;
    return true;
  });
}

/** Both steps on the same photos (no crop). Used by tests and as a fallback. */
export async function scanPhotos(photos: PhotoIn[], fetchImpl: typeof fetch = fetch): Promise<{ classes: PhotoClass[]; fields: ScanField[]; skipped: number }> {
  const { classes, skipped } = await classifyPhotos(photos, fetchImpl);
  const byId = new Map(photos.map((p) => [p.attachmentId, p]));
  const fields = (
    await Promise.all(
      (["inverter", "battery", "panel"] as PlateKind[]).map((kind) =>
        extractPlate(
          kind,
          classes.filter((c) => c.kind === kind && c.legible).map((c) => byId.get(c.attachmentId)!).filter(Boolean),
          fetchImpl,
        ),
      ),
    )
  ).flat();
  return { classes, fields, skipped };
}

export type DocIn = { attachmentId: string; name: string; base64: string };
export type Equipment = { kind: PlateKind; make: string; model: string; qty: number | null; ratingKw: number | null; ratingKwh: number | null; phases: string };
export type DocScan = { equipment: Equipment[]; exportLimitKw: number | null; stringLayout: string; fields: ScanField[]; documents: string[] };

const DOC_PROMPT = `These are PDF documents attached to a WA solar/battery job (invoice, proposal, design, supplier order, Notice of Completion).
List ONLY equipment whose make or model is actually printed in these documents. Many invoices have no line items: then return an empty list. Never guess, never use typical equipment, never invent a document name.
Return JSON only: {"equipment":[{"kind":"panel|inverter|battery","make":"","model":"","qty":null,"ratingKw":null,"ratingKwh":null,"phases":"","quote":"the exact line of text this came from","document":"file name it came from"}],"exportLimitKw":null,"exportQuote":"","stringLayout":""}
Rules: copy model codes character for character. quote must be copied verbatim from the document and contain the model or make. Ignore equipment that is being removed or replaced. qty is the number installed. ratingKw is the inverter AC kW or the panel W divided by 1000. ratingKwh is per battery module if modules are listed, else the total. exportLimitKw only if an approved / applied export limit is printed (quote it in exportQuote). stringLayout like "10+9" only if printed.
If nothing is printed, return {"equipment":[],"exportLimitKw":null,"exportQuote":"","stringLayout":""}.`;

export async function scanDocuments(docs: DocIn[], fetchImpl: typeof fetch = fetch): Promise<DocScan> {
  if (!docs.length) return { equipment: [], exportLimitKw: null, stringLayout: "", fields: [], documents: [] };
  const raw = (await openai(
    [
      { type: "text", text: DOC_PROMPT },
      ...docs.map((d) => ({ type: "file" as const, file: { filename: d.name.replace(/[^\w.\- ]/g, "").slice(0, 60) || "document.pdf", file_data: `data:application/pdf;base64,${d.base64}` } })),
    ],
    fetchImpl,
  )) as {
    equipment?: (Partial<Equipment> & { quote?: unknown; document?: unknown })[];
    exportLimitKw?: unknown;
    exportQuote?: unknown;
    stringLayout?: unknown;
  };
  const names = docs.map((d) => d.name);
  const squash = (t: unknown) => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const equipment: Equipment[] = [];
  for (const e of raw.equipment || []) {
    if (e.kind !== "panel" && e.kind !== "inverter" && e.kind !== "battery") continue;
    if (!e.model && !e.make) continue;
    // Evidence check: the model (or make) must appear in the quoted line, else the item is treated as invented.
    const quote = squash(e.quote);
    if (!quote || (e.model ? !quote.includes(squash(e.model)) : !quote.includes(squash(e.make)))) continue;
    equipment.push({
      kind: e.kind,
      make: String(e.make || "").trim(),
      model: String(e.model || "").trim(),
      qty: Number.isFinite(Number(e.qty)) && Number(e.qty) > 0 ? Math.round(Number(e.qty)) : null,
      ratingKw: Number.isFinite(Number(e.ratingKw)) && Number(e.ratingKw) > 0 ? Number(e.ratingKw) : null,
      ratingKwh: Number.isFinite(Number(e.ratingKwh)) && Number(e.ratingKwh) > 0 ? Number(e.ratingKwh) : null,
      phases: e.phases === "1" || e.phases === "3" ? e.phases : "",
    });
  }
  const exportLimitKw =
    raw.exportLimitKw !== null && raw.exportLimitKw !== "" && Number.isFinite(Number(raw.exportLimitKw)) && squash(raw.exportQuote).includes(squash(raw.exportLimitKw))
      ? Number(raw.exportLimitKw)
      : null;
  const stringLayout = /^\d+(\s*[+]\s*\d+)*$/.test(String(raw.stringLayout || "").trim()) ? String(raw.stringLayout).replace(/\s/g, "") : "";
  const firstDoc = String((raw.equipment || []).find((e) => e && e.document)?.document || "");
  const documentName = (names.find((n) => squash(n) === squash(firstDoc) || squash(n).includes(squash(firstDoc))) || names.join(", ")).slice(0, 80);
  const fields: ScanField[] = [];
  const add = (key: string, value: string | number | null, excerpt: string) => {
    if (value === null || value === "") return;
    fields.push({ key, value: String(value), confidence: "medium", excerpt, kind: "document", documentName });
  };
  for (const e of equipment) {
    const name = e.make && e.model && e.model.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith(e.make.toLowerCase().replace(/[^a-z0-9]/g, "")) ? e.model : [e.make, e.model].filter(Boolean).join(" ");
    const label = `${e.qty ? `${e.qty} × ` : ""}${name}`;
    if (e.kind === "panel") {
      add("panelMake", e.make, label);
      add("panelModel", e.model, label);
      add("panelQty", e.qty, label);
      add("panelWp", e.ratingKw ? Math.round(e.ratingKw * 1000) : null, label);
    } else if (e.kind === "inverter") {
      add("inverterMake", e.make, label);
      add("inverterModel", e.model, label);
      add("inverterKw", e.ratingKw, label);
      add("inverterPhases", e.phases, label);
    } else {
      add("batteryMake", e.make, label);
      add("batteryModel", e.model, label);
      add("batteryModuleCount", e.qty, label);
      if (e.ratingKwh) add("batteryKwh", e.qty && e.qty > 1 ? Number((e.ratingKwh * e.qty).toFixed(2)) : e.ratingKwh, `${label}${e.qty && e.qty > 1 ? ` (${e.ratingKwh} kWh each)` : ""}`);
    }
  }
  add("exportApprovedKw", exportLimitKw, "Export limit in the job documents");
  add("stringLayout", stringLayout, "String layout in the job documents");
  return { equipment, exportLimitKw, stringLayout, fields, documents: docs.map((d) => d.name) };
}

/** Which job PDFs are worth reading for equipment, best first. Bills and receipts are skipped. */
export function pickEquipmentDocs<T extends { name: string; timestamp?: string }>(pdfs: T[], max = 4): T[] {
  const score = (name: string) => {
    const n = name.toLowerCase();
    if (/synergy|bill|receipt|payment|statement|terms|warranty card/.test(n)) return -1;
    if (/invoice/.test(n)) return 6;
    if (/prelim|design|single line|sld/.test(n)) return 5;
    if (/osw|fulfil|order|delivery|packing/.test(n)) return 4;
    if (/notice of completion|noc/.test(n)) return 3;
    if (/quote|proposal/.test(n)) return 2;
    if (/safety cert|esc/.test(n)) return 1;
    return 0;
  };
  return pdfs
    .map((p) => ({ p, s: score(p.name) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || String(b.p.timestamp || "").localeCompare(String(a.p.timestamp || "")))
    .slice(0, max)
    .map((x) => x.p);
}
