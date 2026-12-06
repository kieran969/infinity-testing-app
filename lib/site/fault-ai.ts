import { accountById } from "@/lib/accounts";
import { brandFor } from "@/config/warranty/brands";
import { readEnv } from "@/lib/env";
import { hb } from "@/lib/handbook/store";
import { listNotes, searchAllJobs } from "@/lib/servicem8/client";
import { st } from "@/lib/stock/store";
import type { Brief } from "./brief";
import { buildPickList } from "@/lib/stock/wholesaler";
import { categoryLabel, faultsForModel, modelsIn, parseGuides, searchGuides, supportHours, withSettings, type Guides, type ModelEntry } from "./guides";
import { site } from "./store";
import type { Source, StuckThread, Suggest } from "./types";

/**
 * "I'm stuck": an interactive fault-finding assistant. OpenAI Responses API (vision + tools), with
 * web search (cited) and read-only tools over the job, past ServiceM8 jobs, the handbook, the guides content,
 * the warranty playbook and stock. Safety first; the office is the fallback (escalate).
 * No key or a model error → a guides-only reply marked as fallback (never pretends to be the AI).
 */
export const FAULT_MODEL_DEFAULT = "gpt-4.1";

export type AiReply = { text: string; sources: Source[]; refs: string[]; suggest: Suggest[]; fallback: boolean };
export type Pic = { mime: string; base64: string };

const SYSTEM = `You are Infinity Electrical & Solar's fault-finding assistant for licensed electricians and solar installers on residential sites in Western Australia (Perth). You talk to the installer on their phone.

How to help:
- Work ONE step at a time. Ask one clarifying question or give one check to do, then wait for the result. Keep each reply under about 120 words. Use short numbered steps only when a check has several parts.
- Start from what you know: the job (below), the photos, and the tools. Use the tools before guessing: guides_search for fault codes and commissioning steps, model_lookup for the exact models Infinity buys (manual links, how well the saved codes cover that model, its commissioning guide), past_jobs for how Infinity fixed the same brand/model/symptom before, handbook_search for how Infinity does things, warranty_playbook for the manufacturer's claim route, find_part when a part is needed, support_contact for the brand's tech support line. Use web search for manufacturer manuals, fault code meanings and service bulletins; prefer manufacturer sources and say where it came from.
- On the first reply about a fault, ALWAYS check guides_search (Infinity's saved fault codes) and past_jobs before answering, and use web search when the saved guides don't cover the code or model. Say briefly what you checked.
- If the installer asks what to grab at the wholesaler or for upcoming jobs, call wholesaler_list and summarise what to grab (job by job) and what to check on site; tell them the full list is in My van → Heading to the wholesaler?
- Read photos carefully (error screens, data plates, wiring, isolators, meters). Quote codes and model numbers exactly.

Safety (non-negotiable):
- Before any hands-on check on DC or AC, confirm the installer has isolated and proven dead (test before touch), and follow the manufacturer shutdown sequence (AC then DC/battery as the manual says). DC from panels stays live in daylight: never ask anyone to open DC connectors under load.
- Never advise bypassing, bridging, disabling or defeating protection (RCDs, isolators, arc-fault, insulation monitoring, battery BMS, anti-islanding), or changing grid-protection settings outside the WA network rules.
- Wet or water-damaged DC isolators, connectors or enclosures get REPLACED (and the cause of water entry fixed), never dried out and returned to service. Never suggest heat guns or open flames.
- On a hazard (suspected asbestos, burning smell/smoke/melted parts, water in equipment, damaged battery, exposed live parts, unsafe roof/heat/storm) tell them to STOP, make safe, and use the stop-work guide, and suggest escalating to the office.
- You are guidance, not a replacement for AS/NZS 3000, 5033, 4777, 5139 and the manufacturer's instructions.

Only when an outcome clearly fits, add ONE final line exactly like: [[suggest: fixed]] or [[suggest: warranty]] or [[suggest: escalate]] or [[suggest: call]] or [[suggest: stop-work]] (several allowed, comma separated). Suggest warranty when the evidence points to a faulty product; call when the manufacturer must diagnose remotely; escalate when you're not confident or it needs a decision (price, customer, safety); fixed only when the installer reports it's working. Don't add escalate by default; most replies need no suggestion line.`;

const TOOLS = [
  { type: "function", name: "guides_search", description: "Search Infinity's fault codes, commissioning guides, stop-work decision guides and brand support contacts.", parameters: { type: "object", properties: { query: { type: "string", description: "brand, model, code or symptom" } }, required: ["query"] } },
  { type: "function", name: "model_lookup", description: "Look up a model Infinity buys (inverter, battery, EV charger, optimiser): official manual links, whether the saved fault codes and commissioning come from that exact manual (yes/partial/no), and the saved codes for it.", parameters: { type: "object", properties: { query: { type: "string", description: "model or SKU, e.g. SAJ H2-5K-S2, KH9.9, E5KS-D22" } }, required: ["query"] } },
  { type: "function", name: "wholesaler_list", description: "The installer's 'heading to the wholesaler' pick list: their ServiceM8 jobs for the next few working days, the gear each needs vs their van stock and open restock reminders. Use when they ask what to grab or pick up.", parameters: { type: "object", properties: { query: { type: "string" } }, required: [] } },
  { type: "function", name: "past_jobs", description: "Find past ServiceM8 jobs with the same brand/model/fault code/symptom and read their notes (what fixed it).", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { type: "function", name: "handbook_search", description: "Search the Infinity staff handbook (procedures, who approves what, warranty process, safety).", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { type: "function", name: "warranty_playbook", description: "The manufacturer warranty claim route and evidence Infinity needs for a brand.", parameters: { type: "object", properties: { brand: { type: "string" } }, required: ["brand"] } },
  { type: "function", name: "find_part", description: "Which van or the workshop holds a part right now (by stock count), with the driver.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { type: "function", name: "support_contact", description: "Manufacturer tech support phone, hours (Perth time) and portal for a brand.", parameters: { type: "object", properties: { brand: { type: "string" } }, required: ["brand"] } },
];

let guidesCache: { at: number; g: Guides } | null = null;
let guideSettings: { noShowWaitMin: number; exportLimitText: string } | null = null;
export async function loadGuides(): Promise<Guides> {
  if (guidesCache && Date.now() - guidesCache.at < 60_000) return guidesCache.g;
  const g = parseGuides(await site("getContent").catch(() => []));
  const set = await site("getSettings").catch(() => null);
  guideSettings = set ? { noShowWaitMin: set.noShowWaitMin, exportLimitText: set.exportLimitText } : null;
  guidesCache = { at: Date.now(), g };
  return g;
}
export function resetGuidesCache(): void {
  guidesCache = null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** One model for the AI: manuals, coverage, commissioning page, and the saved codes (short). */
export function modelText(g: Guides, m: ModelEntry): string {
  const codes = faultsForModel(g, m).map((i) => g.faults[i].code);
  return [
    `MODEL ${m.brand} ${m.model} (${categoryLabel(m.category)}${m.sku ? `, SKU ${m.sku}` : ""})`,
    m.manuals.length ? `Manuals: ${m.manuals.map((l) => `${l.title} <${l.url}>`).join("; ")}` : "Manuals: none saved (use web search for the manufacturer manual).",
    `Saved fault codes/commissioning from this exact manual: ${m.coverage}${m.coverage === "no" ? " (don't rely on the brand's saved codes for this model)" : ""}`,
    codes.length ? `Saved codes for it: ${clip(codes.join(", "), 500)} (use guides_search with the code for steps)` : "",
    m.commissioning ? `Commissioning guide in the app: Guides > Commissioning > ${m.brand}` : "No commissioning guide in the app for this model.",
    m.note ? `Note: ${m.note}` : "",
  ].filter(Boolean).join("\n");
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: { jobUuid: string; staffId?: string }): Promise<string> {
  const q = String(args.query || args.brand || "").slice(0, 200);
  try {
    if (name === "guides_search") {
      const g = await loadGuides();
      const hits = searchGuides(g, q, 6);
      if (!hits.length) return g.files.length ? "No matching guide." : "No guides content uploaded yet.";
      return hits
        .map((h) => {
          if (h.type === "fault") {
            const f = g.faults[Number(h.ref.split(":")[1])];
            return [
              `FAULT ${f.brand} ${f.code}: ${f.title} (models: ${clip(f.model, 160)})`,
              `Meaning: ${f.meaning}`,
              f.cause ? `Likely cause: ${f.cause}` : "",
              `On-site steps${f.fixSource === "practice" ? " (general practice, manual says contact after-sales)" : ""}: ${f.steps.map((s, i) => `${i + 1}. ${s}`).join(" ")}`,
              f.safety ? `Safety: ${f.safety}` : "",
              f.warrantyText ? `Warranty: ${f.warrantyText}` : f.warranty ? "Often a warranty fault." : "",
              f.warranty && f.warrantyProcess ? `Claim route: ${clip(f.warrantyProcess, 400)}` : "",
              f.ref ? `Manual ref: ${f.ref}` : "",
              f.source ? `Source: ${f.source}` : "",
            ].filter(Boolean).join("\n");
          }
          if (h.type === "guide") {
            const x = g.guides.find((y) => `guide:${y.id}` === h.ref);
            return `GUIDE ${h.title}\n${clip(x?.md || "", 1500)}`;
          }
          if (h.type === "tree") {
            const t = g.trees.find((y) => `tree:${y.id}` === h.ref);
            const leaves = t ? Object.values(t.nodes).filter((n) => !n.options.length).map((n) => `- ${withSettings(n.text, guideSettings)} [${(n.actions || []).join(", ")}]`).join("\n") : "";
            return `STOP-WORK GUIDE "${h.title}" (the installer can open it under Guides > Stop-work)\nFirst question: ${withSettings(h.snippet, guideSettings)}\nOutcomes:\n${clip(leaves, 1500)}`;
          }
          if (h.type === "model") return modelText(g, g.models[Number(h.ref.split(":")[1])]);
          return `SUPPORT ${h.title}: ${h.snippet}`;
        })
        .join("\n---\n");
    }
    if (name === "wholesaler_list") {
      if (!ctx.staffId) return "Not available.";
      const p = await buildPickList(ctx.staffId, { ai: false });
      const lines = p.jobs.map((j) => `Job ${j.jobNumber} (${j.date}, ${j.types.join("/") || "no kit"}): ${j.lines.filter((l) => l.grab > 0).map((l) => `${l.grab} ${l.unit} ${l.item || l.label}${l.check ? ` [check: ${l.check}]` : ""}`).join("; ") || "van has it"}`);
      if (p.reminders.length) lines.push(`Restock reminders: ${p.reminders.map((l) => `${l.grab} ${l.item}`).join("; ")}`);
      return lines.length ? `${lines.join("\n")}\nFull list: /stock/wholesaler` : "No jobs scheduled in the next few working days.";
    }
    if (name === "model_lookup") {
      const g = await loadGuides();
      if (!g.models.length) return "No model list uploaded yet.";
      const found = modelsIn(g, q, 3);
      const list = found.length ? found : searchGuides(g, q, 20).filter((h) => h.type === "model").slice(0, 3).map((h) => g.models[Number(h.ref.split(":")[1])]);
      return list.length ? list.map((m) => modelText(g, m)).join("\n---\n") : "That model isn't on Infinity's bought-models list. Use web search for the manufacturer manual.";
    }
    if (name === "past_jobs") {
      const found = (await searchAllJobs(q)).jobs.filter((j) => j.uuid !== ctx.jobUuid).slice(0, 6);
      if (!found.length) return "No past jobs matched.";
      const out: string[] = [];
      for (const j of found.slice(0, 5)) {
        const notes = await listNotes(j.uuid).catch(() => []);
        out.push(`Job ${j.jobNumber} (${j.status}${j.date ? `, ${j.date.slice(0, 10)}` : ""}): ${clip(j.description.replace(/\s+/g, " "), 300)}\nNotes: ${clip(notes.map((n) => n.note.replace(/\s+/g, " ")).join(" | "), 700) || "none"}`);
      }
      return out.join("\n---\n");
    }
    if (name === "handbook_search") {
      const hits = await hb("search", q, false, 4);
      return hits.length ? hits.map((h) => `[${h.title}] ${clip(h.snippet || h.text || "", 700)}`).join("\n---\n") : "Nothing in the handbook.";
    }
    if (name === "warranty_playbook") {
      const b = brandFor(q);
      if (!b) return `No playbook entry for "${q}". Use the Warranty Claim form; the office routes it.`;
      return clip(JSON.stringify({ name: b.name, route: b.route, evidence: b.evidence, onRequest: b.onRequest, notes: (b as { notes?: unknown }).notes }), 1500);
    }
    if (name === "find_part") {
      const rows = await st("whereIs", q, 5);
      if (!rows.length) return "Not in the stock catalogue.";
      return rows
        .map((r) => `${r.description}${r.sku ? ` (${r.sku})` : ""}: ${r.places.length ? r.places.map((p) => `${p.name}${p.staffId ? ` (${accountById(p.staffId)?.name || "driver"})` : ""} ${p.qty} ${r.unit}`).join(", ") : "none counted on hand"}`)
        .join("\n");
    }
    if (name === "support_contact") {
      const g = await loadGuides();
      const first = (b: string) => b.toLowerCase().split(/[\s(/]+/)[0];
      const c = g.support.find((x) => first(x.brand) === first(q)) || g.support.find((x) => x.brand.toLowerCase().includes(q.toLowerCase()) || q.toLowerCase().includes(first(x.brand)));
      if (!c) return "No support contact saved for that brand yet.";
      const h = supportHours(c);
      return JSON.stringify({ brand: c.brand, phone: c.show === false ? "not verified: tell the installer to check the manufacturer's site" : c.phone, hoursPerth: h.perth || "not published", hoursAsPublished: c.hours, emailOrPortal: [c.email, c.portal].filter(Boolean).join("; "), verified: c.show !== false, note: "The installer has a tap-to-call button on screen for verified numbers." });
    }
  } catch (error) {
    return `Tool error: ${(error as Error).message.slice(0, 120)}`;
  }
  return "Unknown tool.";
}

export function jobContext(brief: Brief | null, threadJob: { jobNumber: string; address: string }): string {
  if (!brief) return `Job ${threadJob.jobNumber}, ${threadJob.address}. (Job details could not be read from ServiceM8 just now.)`;
  const j = brief.job;
  return [
    `Job ${j.jobNumber} | ${j.status} | ${j.address} | client ${j.companyName}`,
    `Description: ${clip(j.description, 1500)}`,
    brief.system.length ? `System: ${brief.system.map((s) => `${s.label}: ${s.value}`).join("; ")}` : "",
    brief.exportForJob
      ? `EXPORT LIMIT FOR THIS JOB: ${brief.exportForJob.zero ? "zero export" : `${brief.exportForJob.kw} kW`} (${brief.exportForJob.fromApproval ? `Western Power/Synergy preliminary approval${brief.prelim?.ref ? ` ref ${brief.prelim.ref}` : ""}${brief.prelim?.date ? `, ${brief.prelim.date}` : ""}` : "no prelim approval found: fixed default, never above 1.5 kW until the office confirms"})`
      : "",
    brief.prelim?.approvedExportKw != null && brief.prelim.installExportKw != null && brief.prelim.approvedExportKw !== brief.prelim.installExportKw ? `Approved Export Limit (AEL) ${brief.prelim.approvedExportKw} kW is enabled later by Western Power: at commissioning set only ${brief.prelim.installExportKw} kW.` : "",
    brief.prelim ? `Approval details: ${[brief.prelim.inverterKw != null ? `inverter ${brief.prelim.inverterKw} kVA` : "", brief.prelim.batteryKwh != null ? `battery ${brief.prelim.batteryKwh} kWh` : "", brief.prelim.phases || "", ...brief.prelim.conditions].filter(Boolean).join("; ")}${brief.prelim.mismatches.length ? `. MISMATCH: ${brief.prelim.mismatches.join(" ")}` : ""}` : "",
    brief.exportLimit ? `Export in the job notes: ${brief.exportLimit.text}` : "",
    brief.materials.length ? `Materials/line items: ${brief.materials.map((m) => `${m.qty} x ${m.name}${m.serials ? ` [serials ${m.serials}]` : ""}`).join("; ")}` : "",
    brief.notes.length ? `Job notes (newest last): ${clip(brief.notes.map((n) => n.note.replace(/\s+/g, " ")).join(" | "), 2000)}` : "",
    brief.attachments.length ? `Attachments: ${brief.attachments.slice(0, 20).map((a) => a.name).join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

export function parseSuggest(text: string): { text: string; suggest: Suggest[] } {
  const all: Suggest[] = [];
  const clean = text.replace(/\[\[\s*suggest\s*:\s*([^\]]+)\]\]/gi, (_m, list: string) => {
    for (const w of list.split(/[,\s]+/)) {
      const v = w.trim().toLowerCase() as Suggest;
      if (["fixed", "warranty", "escalate", "call", "stop-work"].includes(v) && !all.includes(v)) all.push(v);
    }
    return "";
  });
  return { text: clean.trim(), suggest: all };
}

type InputItem = Record<string, unknown>;

/** History → Responses API input. Photos ride on the tech's turns (last 6 photos only). */
export function toInput(thread: StuckThread, photos: Map<string, Pic>): InputItem[] {
  let budget = 6;
  const withPhotos = new Set<string>();
  for (const m of [...thread.messages].reverse()) {
    for (const id of m.photoIds) if (budget > 0 && photos.has(id)) (withPhotos.add(id), budget--);
  }
  return thread.messages.map((m) => {
    if (m.role === "ai") return { role: "assistant", content: [{ type: "output_text", text: m.text || "(no reply)" }] };
    const who = m.role === "office" ? `[Office (${m.authorName}) replied] ` : "";
    const text = [who + (m.text || ""), m.transcript ? `(voice note) ${m.transcript}` : ""].filter((x) => x.trim()).join("\n") || "(photo)";
    const parts: InputItem[] = [{ type: "input_text", text }];
    for (const id of m.photoIds) {
      const p = photos.get(id);
      if (p && withPhotos.has(id)) parts.push({ type: "input_image", image_url: `data:${p.mime};base64,${p.base64}`, detail: "high" });
    }
    return { role: "user", content: parts };
  });
}

type RespOut = { type: string; call_id?: string; name?: string; arguments?: string; content?: { type: string; text?: string; annotations?: { type: string; url?: string; title?: string }[] }[] };

async function respond(body: Record<string, unknown>, fetchImpl: typeof fetch): Promise<{ output: RespOut[] }> {
  const key = readEnv("OPENAI_API_KEY");
  const res = await fetchImpl("https://api.openai.com/v1/responses", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw Object.assign(new Error(`OpenAI ${res.status}`), { status: res.status, detail: detail.slice(0, 300) });
  }
  return (await res.json()) as { output: RespOut[] };
}

export async function askFaultAi(thread: StuckThread, brief: Brief | null, photos: Map<string, Pic>, fetchImpl: typeof fetch = fetch): Promise<AiReply> {
  if (!readEnv("OPENAI_API_KEY")) return fallbackReply(thread, "The AI isn't set up on the server (no OpenAI key).");
  const model = readEnv("OPENAI_FAULT_MODEL") || FAULT_MODEL_DEFAULT;
  let webTool = readEnv("OPENAI_WEB_SEARCH_TOOL") || "web_search";
  const guides = await loadGuides().catch(() => null);
  const jobText = brief ? `${brief.job.description} ${brief.system.map((x) => x.value).join(" ")} ${brief.materials.map((x) => x.name).join(" ")}` : "";
  const named = guides && jobText ? modelsIn(guides, jobText, 3) : [];
  const modelsCtx = named.length ? `\n\nMODELS ON THIS JOB (Infinity's bought-models list):\n${named.map((m) => modelText(guides!, m)).join("\n---\n")}` : "";
  const policy = guideSettings ? `\n\nINFINITY POLICY (office settings):\n- Export limit wording: ${guideSettings.exportLimitText}\n- Customer no-show / no access: knock, call from the app, wait ${guideSettings.noShowWaitMin} minutes past the booking window start, then escalate to the office.` : "";
  const input: InputItem[] = [{ role: "developer", content: `${SYSTEM}${policy}\n\nTHE JOB (from ServiceM8, read-only):\n${jobContext(brief, thread)}${modelsCtx}\nInstaller: ${thread.staffName}. Today (Perth): ${new Date().toLocaleDateString("en-AU", { timeZone: "Australia/Perth" })}.` }, ...toInput(thread, photos)];
  const refs: string[] = [];
  const sources: Source[] = [];
  for (let round = 0; round < 6; round++) {
    let out: { output: RespOut[] };
    try {
      // First reply in a conversation: make the model look things up before answering.
      const firstTurn = round === 0 && !thread.messages.some((m) => m.role === "ai");
      out = await respond({ model, input, tools: [{ type: webTool }, ...TOOLS], ...(firstTurn ? { tool_choice: "required" } : {}), temperature: 0.2, max_output_tokens: 900 }, fetchImpl);
    } catch (error) {
      const e = error as { status?: number; detail?: string };
      if (e.status === 400 && webTool === "web_search" && /web_search/.test(e.detail || "")) {
        webTool = "web_search_preview";
        round--;
        continue;
      }
      return fallbackReply(thread, `The AI didn't answer (${(error as Error).message}).`);
    }
    const calls = out.output.filter((o) => o.type === "function_call");
    for (const o of out.output) {
      for (const c of o.content || []) for (const a of c.annotations || []) if (a.type === "url_citation" && a.url && !sources.some((s) => s.url === a.url)) sources.push({ url: a.url, title: (a.title || a.url).slice(0, 120) });
    }
    if (!calls.length) {
      const text = out.output.filter((o) => o.type === "message").flatMap((o) => (o.content || []).filter((c) => c.type === "output_text").map((c) => c.text || "")).join("\n").trim();
      const parsed = parseSuggest(text || "I couldn't work that out. Escalate to the office? [[suggest: escalate]]");
      return { text: parsed.text, suggest: parsed.suggest, sources: sources.slice(0, 8), refs, fallback: false };
    }
    input.push(...(out.output as unknown as InputItem[]));
    for (const c of calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(c.arguments || "{}");
      } catch {
        args = {};
      }
      refs.push(`${c.name}: ${String(args.query || args.brand || "").slice(0, 60)}`);
      input.push({ type: "function_call_output", call_id: c.call_id, output: await runTool(String(c.name), args, { jobUuid: thread.jobUuid, staffId: thread.staffId }) });
    }
  }
  return fallbackReply(thread, "The AI took too many steps.");
}

/** No model: search the guides with what the tech said, and say plainly that this isn't the AI. */
export async function fallbackReply(thread: StuckThread, why: string): Promise<AiReply> {
  const said = thread.messages.filter((m) => m.role === "tech").map((m) => `${m.text} ${m.transcript}`).join(" ");
  const g = await loadGuides().catch(() => null);
  const hits = g ? searchGuides(g, said, 3) : [];
  const lines = [`${why} Here's what the saved guides say. Isolate and prove dead before any hands-on check.`];
  for (const h of hits) {
    if (h.type === "fault" && g) {
      const f = g.faults[Number(h.ref.split(":")[1])];
      lines.push(`**${f.brand} ${f.code}${f.title ? `: ${f.title}` : ""}**${f.meaning ? `\n${f.meaning}` : ""}${f.steps.length ? `\n${f.steps.slice(0, 5).map((s, i) => `${i + 1}. ${s}`).join("\n")}` : ""}`);
    } else lines.push(`**${h.title}**: ${h.snippet}`);
  }
  if (!hits.length) lines.push("No saved guide matches yet. Escalate to the office, or call the brand's tech support.");
  return { text: lines.join("\n\n"), sources: [], refs: hits.map((h) => h.ref), suggest: ["escalate", "call"], fallback: true };
}

/** Warranty form prefill from the conversation (model if available, else simple patterns). */
export async function warrantyPrefill(thread: StuckThread, brief: Brief | null, fetchImpl: typeof fetch = fetch): Promise<{ faultDescription: string; errorCodes: string; make: string; model: string; serial: string }> {
  const convo = thread.messages.map((m) => `${m.role.toUpperCase()}: ${m.text} ${m.transcript}`.trim()).join("\n");
  const codes = [...new Set((convo.match(/\b(?:[A-Z]{1,3}[- ]?\d{2,4}|ERR?\s?\d{2,4})\b/g) || []).map((c) => c.trim()))].slice(0, 5).join(", ");
  const base = { faultDescription: clip(thread.messages.filter((m) => m.role === "tech").map((m) => `${m.text} ${m.transcript}`.trim()).filter(Boolean).join(". "), 900), errorCodes: codes, make: "", model: "", serial: "" };
  if (!readEnv("OPENAI_API_KEY")) return base;
  try {
    const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${readEnv("OPENAI_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: readEnv("OPENAI_MODEL") || "gpt-4.1-mini",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: `From this fault-finding conversation and job, fill a warranty claim. Return JSON {"faultDescription":"symptom, how often, effect, what was checked (max 600 chars)","errorCodes":"","make":"","model":"","serial":""}. Only facts stated; blank if unknown.\nJOB:\n${jobContext(brief, thread)}\nCONVERSATION:\n${clip(convo, 6000)}` }],
      }),
    });
    if (!res.ok) return base;
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const j = JSON.parse(body.choices?.[0]?.message?.content || "{}") as Record<string, unknown>;
    const s = (k: string, fb: string) => (typeof j[k] === "string" && String(j[k]).trim() ? String(j[k]).trim().slice(0, 900) : fb);
    return { faultDescription: s("faultDescription", base.faultDescription), errorCodes: s("errorCodes", base.errorCodes), make: s("make", ""), model: s("model", ""), serial: s("serial", "") };
  } catch {
    return base;
  }
}

/** One-paragraph fix summary for the job note / FAQ (model if available). */
export function threadNote(thread: StuckThread, heading: string): string {
  const lines = [heading, `Job ${thread.jobNumber}. Raised by ${thread.staffName}.`];
  for (const m of thread.messages.slice(-30)) {
    const who = m.role === "ai" ? "AI" : m.role === "office" ? `Office (${m.authorName})` : m.authorName;
    const body = [m.text, m.transcript ? `[voice] ${m.transcript}` : "", m.photoIds.length ? `[${m.photoIds.length} photo(s)]` : ""].filter(Boolean).join(" ");
    lines.push(`${who}: ${clip(body.replace(/\s+/g, " "), 600)}`);
  }
  if (thread.fix) lines.push(`FIX: ${thread.fix}`);
  return clip(lines.join("\n"), 8000);
}

export type ScreenRead = { brand: string; model: string; code: string; screenText: string; device: string; ok: boolean };

/** Photo fault finder: read an inverter/battery/meter screen (or label) into brand, model and code. */
export async function readScreen(photo: Pic, hint = "", fetchImpl: typeof fetch = fetch): Promise<ScreenRead> {
  const none: ScreenRead = { brand: "", model: "", code: "", screenText: "", device: "", ok: false };
  if (!readEnv("OPENAI_API_KEY")) return none;
  try {
    const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${readEnv("OPENAI_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: readEnv("OPENAI_FAULT_MODEL") || FAULT_MODEL_DEFAULT,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: `This is a photo from a solar/battery/electrical site: an inverter, battery, meter, app or device screen, LEDs or a rating label. Read it. Return JSON {"device":"inverter|battery|meter|optimiser|app|label|other","brand":"","model":"","code":"the fault/error/alarm code exactly as shown, blank if none","screenText":"all text on the screen, short"}. Only what you can see; blank if unsure.${hint ? ` Installer says: ${clip(hint, 300)}` : ""}` },
              { type: "image_url", image_url: { url: `data:${photo.mime};base64,${photo.base64}` } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) return none;
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const j = JSON.parse(body.choices?.[0]?.message?.content || "{}") as Record<string, unknown>;
    const g = (k: string) => (typeof j[k] === "string" ? String(j[k]).trim().slice(0, 300) : "");
    return { brand: g("brand"), model: g("model"), code: g("code"), screenText: g("screenText"), device: g("device"), ok: true };
  } catch {
    return none;
  }
}
