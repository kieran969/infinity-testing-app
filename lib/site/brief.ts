import { serviceMode } from "@/lib/mode";
import { getJob, getJobContact, listAttachments, listNotes, sm8 } from "@/lib/servicem8/client";
import type { AttachmentRecord, JobRecord, NoteRecord } from "@/lib/servicem8/types";
import { findPylonDesign, pylonEnabled, type PylonDesign } from "./pylon";
import { DEFAULT_EXPORT_KW, fileKind, findPrelim, isBillName, isPrelimName, isProposalName, NO_PRELIM_TEXT, readDocument, siteIds, type DocRead, type MeterConfirm, type PrelimInfo, type SiteIdsInfo, type Src } from "./prelim";
import { site } from "./store";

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
  /** Western Power / Synergy preliminary approval: "Export limit for this job". null = none found. */
  prelim: PrelimInfo | null;
  /** What to set at commissioning: the approval's export kW, or the 1.5 kW fixed default when there's no approval. */
  exportForJob: { kw: number; zero: boolean; fromApproval: boolean; text: string };
  siteIds: SiteIdsInfo;
  fetchedAt: string;
};

const MAX_READS = 5;

/** Attachments worth reading for the approval / NMI / meter: approval-named files, the Signed Proposal, then (content search) other documents. */
export function docCandidates(atts: BriefAttachment[]): { att: BriefAttachment; why: "name" | "proposal" | "bill" | "content" }[] {
  const named = atts.filter((a) => isPrelimName(a.name) && a.group !== "app").map((att) => ({ att, why: "name" as const }));
  const prop = atts.filter((a) => isProposalName(a.name) && a.kind === "pdf").slice(0, 1).map((att) => ({ att, why: "proposal" as const }));
  const bill = atts.filter((a) => isBillName(a.name) && a.kind === "pdf").slice(0, 1).map((att) => ({ att, why: "bill" as const }));
  const other = named.length ? [] : atts.filter((a) => a.group === "document" && (a.kind === "pdf" || fileKind(a) === "email") && !isProposalName(a.name) && !isBillName(a.name)).slice(0, 2).map((att) => ({ att, why: "content" as const }));
  return [...named.slice(0, 2), ...prop, ...bill, ...other].slice(0, MAX_READS);
}

/** Read (or reuse the cached read of) each candidate document. Cached by attachment id in the Durable Object; failures retry next time. */
async function readDocs(jobUuid: string, cands: ReturnType<typeof docCandidates>): Promise<{ att: BriefAttachment; why: string; read: DocRead }[]> {
  const cache = (await site("getDocReads", cands.map((c) => c.att.uuid)).catch(() => ({}))) as Record<string, DocRead>;
  const out: { att: BriefAttachment; why: string; read: DocRead }[] = [];
  for (const c of cands) {
    let read = cache[c.att.uuid];
    if (!read) {
      read = await readDocument(c.att);
      if (!read.error) await site("saveDocRead", c.att.uuid, jobUuid, read).catch(() => undefined);
    }
    out.push({ ...c, read });
  }
  return out;
}

export function exportForJob(prelim: PrelimInfo | null): Brief["exportForJob"] {
  if (prelim && (prelim.exportKw != null || prelim.zeroExport)) {
    const zero = prelim.zeroExport || prelim.exportKw === 0;
    const later = prelim.installExportKw != null && prelim.approvedExportKw != null && prelim.approvedExportKw !== prelim.installExportKw ? `; approved max ${prelim.approvedExportKw} kW is enabled later by Western Power, don't set it now` : "";
    return { kw: zero ? 0 : prelim.exportKw!, zero, fromApproval: true, text: zero ? "Zero export (approval)" : `${prelim.exportKw} kW at installation (approval${prelim.ref ? ` ${prelim.ref}` : ""})${later}` };
  }
  return { kw: DEFAULT_EXPORT_KW, zero: false, fromApproval: false, text: prelim ? `Approval found but no export figure read: don't go above ${DEFAULT_EXPORT_KW} kW until the office confirms.` : NO_PRELIM_TEXT };
}

/** Prelim approval + NMI / meter from the job (pure, so tests can feed synthetic sources). */
export function jobApproval(input: { job: JobRecord; notes: NoteRecord[]; docs: { att: BriefAttachment; why: string; read: DocRead }[]; confirmed: MeterConfirm | null }) {
  const { job, notes, docs } = input;
  const docSrc = docs.map((d) => ({
    text: d.read.lines.join("\n"),
    source: d.read.kind === "prelim" ? `approval: ${d.att.name}` : d.read.kind === "proposal" || d.why === "proposal" ? `proposal: ${d.att.name}` : d.read.kind === "bill" || d.why === "bill" ? `bill: ${d.att.name}` : `document: ${d.att.name}`,
    attachmentId: d.att.uuid,
    kind: d.why === "name" && d.read.kind === "other" && !d.read.lines.length ? ("prelim" as const) : d.read.kind,
    fileKind: fileKind(d.att),
    unread: !d.read.lines.length,
  }));
  const texts: Src[] = [{ text: job.description, source: "job description" }, ...notes.map((n) => ({ text: n.note, source: "job note" }))];
  const custom: Src[] = job.customFields ? [{ text: Object.entries(job.customFields).map(([k, v]) => `${/nmi/i.test(k) ? "NMI" : /meter/i.test(k) ? "Meter No" : k}: ${v}`).join("\n"), source: "ServiceM8 custom fields" }] : [];
  const proposals = docSrc.filter((d) => d.kind === "proposal");
  const prelim = findPrelim(docSrc, texts, [...proposals, texts[0]]);
  const ids = siteIds([...docSrc.filter((d) => d.kind === "prelim"), ...docSrc.filter((d) => d.kind === "bill"), ...proposals, ...custom, ...texts, ...docSrc.filter((d) => d.kind === "other")], input.confirmed);
  if (input.confirmed?.nmi && ids.nmi && input.confirmed.nmi.slice(0, 10) !== ids.nmi.value.slice(0, 10)) ids.warnings.push(`NMI typed on site (${input.confirmed.nmi}) differs from ${ids.nmi.source} (${ids.nmi.value}).`);
  return { prelim, exportForJob: exportForJob(prelim), siteIds: ids };
}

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
  const docs = await readDocs(jobUuid, docCandidates(atts)).catch(() => []);
  const confirmed = ((await site("getMeterConfirm", jobUuid).catch(() => null)) as MeterConfirm | null) || null;
  const approval = jobApproval({ job, notes, docs, confirmed });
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
    ...approval,
    fetchedAt: now.toISOString(),
  };
}
