import { serviceMode } from "@/lib/mode";
import { getJob, getJobContact, listAttachments, listNotes, sm8 } from "@/lib/servicem8/client";
import type { AttachmentRecord, JobRecord, NoteRecord } from "@/lib/servicem8/types";
import { findPylonDesign, pylonEnabled, type PylonDesign } from "./pylon";

/**
 * Full job brief, read-only from ServiceM8 (the master record). Nothing here is stored server-side;
 * the phone caches the brief (IndexedDB) and its photos (Cache Storage) for no-signal sites.
 */
export type BriefAttachment = AttachmentRecord & { group: "design" | "roof" | "switchboard" | "photo" | "document" | "app" };
export type Material = { name: string; qty: number; serials: string };
export type Brief = {
  job: JobRecord;
  contact: { name: string; phone: string } | null;
  system: { label: string; value: string }[];
  access: string[];
  exportLimit: { kw: number | null; text: string; source: string } | null;
  noc: string | null;
  notes: NoteRecord[];
  attachments: BriefAttachment[];
  materials: Material[];
  design: { pylon: PylonDesign | null; pylonApi: boolean; attachment: BriefAttachment | null };
  fetchedAt: string;
};

const APP_DOC = /^(take ?5|solar|commissioning|noc|esc|enotice|warranty|variation|layout|stuck|test|report)[^/]*-\d{3,}/i;

export function groupAttachment(a: AttachmentRecord): BriefAttachment["group"] {
  const n = a.name.toLowerCase();
  if (APP_DOC.test(n) || /lodgement-pack|esc-draft/.test(n)) return "app";
  if (/pylon|design|layout|proposal|signed proposal|site plan|panel plan/.test(n)) return "design";
  if (/roof|array|tile|tin|colorbond/.test(n)) return "roof";
  if (/switch ?board|msb|meter|db\b|sub ?board/.test(n)) return "switchboard";
  if (a.kind === "image") return "photo";
  return "document";
}

const SYSTEM_KEYS: [RegExp, string][] = [
  [/^description of works:?\s*(.*)$/i, "Works"],
  [/^panel(?:s| qty)?(?: qty)?(?: &| and)? ?spec:?\s*(.+)$/i, "Panels"],
  [/^(\d+\s*x\s+.+\b\d{3}\s?W\b.*)$/i, "Panels"],
  [/^inverter(?: brand)?(?: &| and)? ?spec:?\s*(.+)$/i, "Inverter"],
  [/^inverter:\s*(.+)$/i, "Inverter"],
  [/^battery(?: brand)?(?: &| and)? ?spec:?\s*(.+)$/i, "Battery"],
  [/^battery:\s*(.+)$/i, "Battery"],
  [/^battery module qty:?\s*(.+)$/i, "Battery modules"],
  [/^(\d+\s*strings?.*)$/i, "Strings"],
  [/^nmi:?\s*(.+)$/i, "NMI"],
  [/^meter(?: no\.?| number)?:?\s*(.+)$/i, "Meter"],
  [/^backup circuits?:?\s*(.+)$/i, "Backup circuits"],
  [/^(?:roof|roof type):?\s*(.+)$/i, "Roof"],
  [/^phase:?\s*(.+)$/i, "Phases"],
];

export function systemLines(description: string): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const raw of description.split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    for (const [re, label] of SYSTEM_KEYS) {
      const m = line.match(re);
      if (m && m[1]?.trim()) {
        if (!out.some((o) => o.label === label && o.value === m[1].trim())) out.push({ label, value: m[1].trim().slice(0, 200) });
        break;
      }
    }
  }
  return out.slice(0, 14);
}

const ACCESS = /\b(access|gate|code|key ?safe|lock ?box|dog|pet|parking|park |driveway|ladder|roof access|side gate|tenant|occupant|call (?:before|ahead)|knock|alarm|meter box key|two storey|double storey|steep|scaffold)\b/i;

export function accessLines(texts: string[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    for (const raw of t.split(/\n|(?<=\.)\s+/)) {
      const line = raw.trim();
      if (line.length > 3 && line.length < 300 && ACCESS.test(line) && !/^description of works/i.test(line) && !out.includes(line)) out.push(line);
    }
  }
  return out.slice(0, 8);
}

/** Export limit from notes/description, e.g. "Export limit 5 kW", "export: 1.5kW", "zero export", "NOC approved ... 5kW export". */
export function findExportLimit(texts: { text: string; source: string }[]): Brief["exportLimit"] {
  for (const { text, source } of texts) {
    const zero = text.match(/\b(zero|nil|no)[ -]export\b[^\n]*/i);
    if (zero) return { kw: 0, text: zero[0].trim().slice(0, 160), source };
    const m = text.match(/export(?:\s+limit(?:ed)?(?:\s+to)?|\s+limitation|\s+capacity|\s+approved)?\s*(?:of|:|=|-)?\s*(\d+(?:\.\d+)?)\s*kw\b[^\n]*/i) || text.match(/(\d+(?:\.\d+)?)\s*kw\s+export(?: limit)?\b[^\n]*/i);
    if (m) return { kw: Number(m[1]), text: m[0].trim().slice(0, 160), source };
  }
  return null;
}

export function findNoc(texts: string[]): string | null {
  for (const t of texts) {
    const line = t.split(/\n/).find((l) => /\b(NOC|ESC|notice of completion|enotice|preliminary notice|western power application|synergy application|DER application)\b/i.test(l));
    if (line) return line.trim().slice(0, 200);
  }
  return null;
}

const MOCK_MATERIALS: Record<string, Material[]> = {
  "job-10482": [
    { name: "Jinko Tiger Neo JKM440N-54HL4 440W", qty: 15, serials: "" },
    { name: "Fronius Primo GEN24 6.0 Plus", qty: 1, serials: "" },
    { name: "BYD Battery-Box Premium HVS 10.2", qty: 1, serials: "" },
    { name: "DC isolator 4P 1200V (rooftop)", qty: 2, serials: "" },
  ],
};

export async function listMaterials(jobUuid: string): Promise<Material[]> {
  if (serviceMode() === "mock") return MOCK_MATERIALS[jobUuid] || [];
  const res = await sm8(`jobmaterial.json?%24filter=${encodeURIComponent(`job_uuid eq '${jobUuid}'`)}`);
  if (!res.ok) return [];
  const rows = (await res.json()) as Record<string, unknown>[];
  return rows
    .filter((r) => String(r.active ?? "1") === "1")
    .map((r) => ({ name: String(r.name || "").slice(0, 200), qty: Number(r.quantity) || 0, serials: String(r.serial_numbers || r.serial_number || "").slice(0, 300) }))
    .filter((m) => m.name);
}

export async function buildBrief(jobUuid: string, now = new Date()): Promise<Brief | null> {
  const job = await getJob(jobUuid);
  if (!job) return null;
  const [notes, attachments, contact, materials] = await Promise.all([
    listNotes(jobUuid).catch(() => [] as NoteRecord[]),
    listAttachments(jobUuid).catch(() => [] as AttachmentRecord[]),
    getJobContact(jobUuid).catch(() => null),
    listMaterials(jobUuid).catch(() => [] as Material[]),
  ]);
  const atts = attachments.map((a) => ({ ...a, group: groupAttachment(a) }));
  const texts = [{ text: job.description, source: "job description" }, ...notes.map((n) => ({ text: n.note, source: "job note" }))];
  const pylon = pylonEnabled() ? await findPylonDesign(job.jobNumber, job.address).catch(() => null) : null;
  const designAtt = atts.find((a) => a.group === "design" && a.kind === "image") || atts.find((a) => a.group === "design") || null;
  return {
    job,
    // The demo placeholder number is never shown or dialled.
    contact: contact ? { name: contact.name, phone: contact.phone.replace(/\D/g, "") === "0400000000" ? "" : contact.phone } : null,
    system: systemLines(job.description),
    access: accessLines(texts.map((t) => t.text)),
    exportLimit: findExportLimit(texts),
    noc: findNoc(texts.map((t) => t.text)),
    notes,
    attachments: atts,
    materials,
    design: { pylon, pylonApi: pylonEnabled(), attachment: designAtt },
    fetchedAt: now.toISOString(),
  };
}
