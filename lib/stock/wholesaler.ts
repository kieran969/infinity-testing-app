import type { JobKit } from "@/config/stock/job-kits";
import { readEnv } from "@/lib/env";
import { getJob, listAttachments } from "@/lib/servicem8/client";
import { listMaterials } from "@/lib/site/brief";
import { myJobUuids } from "@/lib/site/myjobs";
import { addDays, isWorkday, perthDay } from "@/lib/timesheets/time";
import { st } from "./store";

/**
 * "Heading to the wholesaler?": the tech's ServiceM8 jobs (read-only) for today + the next N working days →
 * job types → the office's job kits (+ AI on top) → compared with what's on their van and their open restock
 * reminders → a pick list per job: need / in van / grab, with "check on site" caveats. Never prices; never
 * contacts or orders from a supplier.
 */
export type PickLine = {
  key: string; label: string; itemId: string | null; item: string; unit: string; need: number; inVan: number | null; grab: number;
  why: string; check: string; source: "kit" | "job material" | "ai" | "reminder";
};
export type PickJob = { jobUuid: string; jobNumber: string; date: string; title: string; types: string[]; equipment: string[]; proposal: boolean; lines: PickLine[]; caveats: string[]; summary: string };
export type PickPlan = {
  generatedAt: string; from: string; to: string; days: number; van: { id: string; name: string } | null;
  jobs: PickJob[]; reminders: PickLine[]; ai: "used" | "off" | "failed" | "no key"; note: string;
};

const MAJOR = /\b(panels?|inverter|battery|batteries|powerwall|wall connector|charger|ev ?charger|\d{3}\s?w|\d+(?:\.\d+)?\s?kwh?|optimi[sz]er|modules?|fronius|sungrow|goodwe|solaredge|enphase|huawei|sma|byd|alphaess|sigenergy|primo|symo|gen24|battery-box|jinko|trina|longi|q\.?cells|zappi|wallbox|tesla)\b/i;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** Job text for the AI and the type match: no phone numbers or emails. */
export const scrub = (t: string) =>
  t
    .replace(/\b(NMI|meter\s*(?:no\.?|number|#)?)\s*[:#]?\s*[\dA-Z][\dA-Z\s-]{4,}\d/gi, "$1 [ref]")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(?:\+?61\s?|\b0)[2-478](?:[\s()-]?\d){8}\b/g, "[phone]");

export function jobTypes(text: string, kits: JobKit[]): string[] {
  const out: string[] = [];
  for (const k of kits) {
    try {
      if (k.match && new RegExp(k.match, "i").test(text)) out.push(k.type);
    } catch {
      /* bad pattern: skipped (the office editor validates) */
    }
  }
  return out;
}

/** Today plus the next `n` working days (WA public holidays and weekends skipped). */
export function windowDays(today: string, n: number): string[] {
  const days = [today];
  let d = today;
  while (days.length < n + 1) {
    d = addDays(d, 1);
    if (isWorkday(d)) days.push(d);
  }
  return days;
}

type Draft = Omit<PickLine, "inVan" | "grab" | "itemId" | "item" | "unit"> & { search: string; unit: string };

export async function buildPickList(staffId: string, opts: { now?: Date; fetchImpl?: typeof fetch; ai?: boolean } = {}): Promise<PickPlan> {
  const now = opts.now || new Date(await st("clockNow"));
  const today = perthDay(now);
  const set = await st("getWholesalerSettings");
  const days = windowDays(today, set.daysAhead);
  const to = days[days.length - 1];
  const kits = await st("getJobKits");
  const van = await st("vanFor", staffId);
  const span = Math.round((Date.parse(to) - Date.parse(today)) / 86400_000) + 1;
  const mine = (await myJobUuids(staffId, now, span).catch(() => [])).filter((j) => days.includes(j.day)).slice(0, 12);

  const jobs: (PickJob & { drafts: Draft[]; text: string })[] = [];
  for (const j of mine) {
    const job = await getJob(j.uuid).catch(() => null);
    if (!job || job.active === false || /^(completed|quote|unsuccessful|cancell?ed)$/i.test(job.status)) continue;
    const [materials, atts] = await Promise.all([listMaterials(j.uuid).catch(() => []), listAttachments(j.uuid).catch(() => [])]);
    const proposal = atts.some((a) => /signed proposal|proposal|quote/i.test(a.name));
    const text = scrub([job.description, ...materials.map((m) => m.name), ...atts.filter((a) => /proposal|design|quote|ev|charger/i.test(a.name)).map((a) => a.name)].join("\n"));
    const types = jobTypes(text, kits);
    const drafts: Draft[] = [];
    for (const t of types) {
      const kit = kits.find((k) => k.type === t)!;
      for (const l of kit.lines) drafts.push({ key: l.key, label: l.label, search: l.search, unit: l.unit, need: l.qty, why: l.why, check: l.check || "", source: "kit" });
    }
    // Job materials that are van gear (glands, isolators, cable) rather than the main equipment.
    for (const m of materials) {
      if (MAJOR.test(m.name)) continue;
      drafts.push({ key: `mat-${drafts.length}`, label: m.name, search: m.name.replace(/\([^)]*\)/g, " ").split(/\s+/).slice(0, 3).join(" "), unit: "each", need: m.qty || 1, why: "On the ServiceM8 job materials.", check: "", source: "job material" });
    }
    jobs.push({
      jobUuid: j.uuid, jobNumber: job.jobNumber, date: j.day, title: clip(job.description.split(/\n|\. /)[0] || "", 90), types, proposal,
      equipment: materials.filter((m) => MAJOR.test(m.name)).map((m) => `${m.qty} × ${m.name}`).slice(0, 6),
      lines: [], caveats: [], summary: "", drafts, text,
    });
  }

  let ai: PickPlan["ai"] = !set.useAi || opts.ai === false ? "off" : readEnv("OPENAI_API_KEY") ? "used" : "no key";
  if (ai === "used" && jobs.length) {
    try {
      const out = await aiReview(jobs.map((j) => ({ jobNumber: j.jobNumber, date: j.date, types: j.types, text: clip(j.text, 1200), equipment: j.equipment, draft: j.drafts.map((d) => ({ key: d.key, label: d.label, qty: d.need, unit: d.unit })) })), opts.fetchImpl || fetch);
      for (const r of out) {
        const job = jobs.find((x) => x.jobNumber === r.jobNumber);
        if (!job) continue;
        for (const a of r.adjust || []) {
          const d = job.drafts.find((x) => x.key === a.key);
          if (!d) continue;
          if (a.qty != null && Number.isFinite(Number(a.qty))) d.need = Math.max(0, Number(a.qty));
          if (a.why) d.why = clip(String(a.why), 200);
          if (a.check) d.check = clip(String(a.check), 240);
        }
        for (const a of (r.add || []).slice(0, 6)) {
          if (!a.label) continue;
          job.drafts.push({ key: `ai-${job.drafts.length}`, label: clip(String(a.label), 120), search: String(a.search || a.label).slice(0, 60), unit: String(a.unit || "each").slice(0, 12), need: Math.max(1, Number(a.qty) || 1), why: clip(String(a.why || ""), 200), check: clip(String(a.check || ""), 240), source: "ai" });
        }
        job.caveats.push(...(r.caveats || []).map((c) => clip(String(c), 200)).slice(0, 4));
        job.summary = clip(String(r.summary || ""), 240);
      }
    } catch {
      ai = "failed";
    }
  }

  // Match every line to a van item / the catalogue in one store call, then allocate the van's stock job by job.
  const all = jobs.flatMap((j) => j.drafts);
  const reminders = van ? await st("listReminders", { locationId: van.id }) : [];
  const matched = await st("matchGear", van?.id || null, all.map((d) => d.search));
  const avail = new Map<string, number>();
  let i = 0;
  for (const j of jobs) {
    for (const d of j.drafts) {
      const m = matched[i++];
      if (m && !avail.has(m.itemId)) avail.set(m.itemId, Math.max(0, m.inVan ?? 0));
      const have = m ? avail.get(m.itemId)! : null;
      const grab = have == null ? d.need : Math.max(0, Math.ceil((d.need - have) * 100) / 100);
      if (m) avail.set(m.itemId, Math.max(0, (have ?? 0) - d.need));
      j.lines.push({ key: d.key, label: d.label, itemId: m?.itemId || null, item: m?.description || "", unit: m?.unit || d.unit, need: d.need, inVan: m ? (m.inVan ?? null) : null, grab, why: d.why, check: d.check, source: d.source });
    }
    if (!j.types.length) j.caveats.unshift("No job kit matches this job type: check the job notes, or ask the office to add a kit.");
    if (j.lines.some((l) => !l.itemId)) j.caveats.push("Lines without a van item aren't on the stock list: tick them off, but they won't add to van stock.");
  }
  const remLines: PickLine[] = reminders.map((r) => ({
    key: `rem-${r.id}`, label: r.description, itemId: r.itemId, item: r.description, unit: r.unit, need: r.need, inVan: r.qty, grab: r.need,
    why: r.status === "ordered" ? `On order${r.orderPo ? ` (${r.orderPo})` : ""}: only grab it if you need it before ${r.pausedUntil}.` : `Restock reminder: ${r.kind === "out" ? "ran out" : "running low"}.`, check: "", source: "reminder",
  }));
  return {
    generatedAt: now.toISOString(), from: today, to, days: set.daysAhead, van: van ? { id: van.id, name: van.name } : null,
    jobs: jobs.map(({ drafts: _d, text: _t, ...j }) => j), reminders: remLines, ai,
    note: ai === "used" ? "Job kits plus an AI review of your job notes. Check quantities on site." : ai === "failed" ? "The AI review didn't answer: this is the office's job kits only." : "From the office's job kits (AI review is off).",
  };
}

type AiOut = { jobNumber: string; adjust?: { key: string; qty?: number; why?: string; check?: string }[]; add?: { label: string; search?: string; qty?: number; unit?: string; why?: string; check?: string }[]; caveats?: string[]; summary?: string };

async function aiReview(jobs: unknown[], fetchImpl: typeof fetch): Promise<AiOut[]> {
  const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${readEnv("OPENAI_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: readEnv("OPENAI_MODEL") || "gpt-4.1-mini",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "You help a licensed electrician in Western Australia (solar, batteries, EV chargers, switchboards) decide what consumables and protection gear to grab at the electrical wholesaler for the next few days of jobs.",
            "Each job comes with its notes and a draft list from the office's job kit. Adjust quantities where the notes say so (e.g. an 18 m run needs about 20 m of cable; a 3-phase charger needs a 3-pole device), add anything clearly missing (max 4 per job), and give short 'check on site' caveats where you can't be sure (cable run length, charger or inverter rating, board space, wall type).",
            "Follow AS/NZS 3000, 3008, 4777, 5033, 5139. Never suggest bypassing protection. Don't list the main equipment (panels, inverter, battery, charger): that's delivered. No brands or prices.",
            'Return JSON only: {"jobs":[{"jobNumber":"","summary":"one line: what to watch for","adjust":[{"key":"draft key","qty":0,"why":"","check":""}],"add":[{"label":"","search":"2-3 catalogue words","qty":0,"unit":"each|m|pack","why":"","check":""}],"caveats":[""]}]}',
          ].join("\n"),
        },
        { role: "user", content: JSON.stringify({ jobs }) },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const parsed = JSON.parse(data.choices?.[0]?.message?.content || "{}") as { jobs?: AiOut[] };
  return Array.isArray(parsed.jobs) ? parsed.jobs : [];
}

/** Plain text for "share / copy". */
export function pickListText(p: PickPlan): string {
  const lines = [`Wholesaler list${p.van ? ` for ${p.van.name}` : ""} (${p.from} to ${p.to})`];
  for (const j of p.jobs) {
    const grab = j.lines.filter((l) => l.grab > 0);
    lines.push("", `Job ${j.jobNumber} · ${j.date}${j.types.length ? ` · ${j.types.join(", ")}` : ""}`);
    for (const l of grab) lines.push(`☐ ${l.grab} ${l.unit === "each" ? "" : `${l.unit} `}${l.item || l.label}${l.check ? `  (check: ${l.check})` : ""}`);
    if (!grab.length) lines.push("Nothing extra: the van has it.");
  }
  if (p.reminders.length) {
    lines.push("", "Restock reminders");
    for (const l of p.reminders) lines.push(`☐ ${l.grab} ${l.item}`);
  }
  return lines.join("\n");
}
