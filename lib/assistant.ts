import { GUIDANCE_DISCLAIMER } from "@/config/theme";
import { readEnv } from "@/lib/env";
import { flattenFields, getForm, getTemplate, sectionsFor, signageReference, signsFor, type SignageFlags } from "@/lib/sheets/load";
import { dynamicLimits, limitText } from "@/lib/sheets/derive";
import { fieldWarning, issuesForDraft } from "@/lib/sheets/validate";
import type { FieldValue } from "@/lib/sheets/types";
import { brandFor, brandTableText } from "@/config/warranty/brands";
import { FORMS } from "@/config/forms";
import { hb } from "@/lib/handbook/store";
import type { Chunk } from "@/lib/handbook/search";
import { parseMarkdown, plain, type ListItem } from "@/lib/handbook/markdown";

export type AssistantFlag = {
  id: string;
  label: string;
  reason: string;
  recheck: string;
};

export type AssistantTurn = { role: "user" | "assistant"; content: string };

export type AssistantSource = { slug: string; anchor: string; title: string; heading: string };
export type AssistantAction = { type: "open_form" | "open_link"; templateId: string; label: string; href?: string };

/** "Heading to the wholesaler, what should I grab?" → the pick list (no AI call needed to recognise it). */
export function isWholesalerQuestion(text: string): boolean {
  return /\b(wholesaler|wholesale|reece|middys|haymans|rexel|l&h|lawrence and hanson|cnw|supplier|trade counter)\b/i.test(text) || /\bwhat (?:should|do) i (?:grab|pick up|get|need)\b/i.test(text) || /\b(?:grab|pick up)\b.*\b(?:tomorrow|this week|next jobs?|my jobs?)\b/i.test(text);
}

export function wholesalerResult(): AssistantResult {
  return { reply: "Heading to the wholesaler? I've checked your ServiceM8 jobs for the next few working days against your van stock and restock reminders. Open the list to see what to grab for each job, with what to check on site.", flags: [], steps: [], stepParts: [], stepsFrom: null, source: null, sources: [], notCovered: false, askWho: "", actions: [{ type: "open_link", templateId: "wholesaler", label: "🛒 Open my wholesaler list", href: "/stock/wholesaler" }] };
}
export type AssistantResult = {
  reply: string;
  flags: AssistantFlag[];
  steps: string[];
  /** Where each handbook part starts in steps (heading says who, e.g. "Step by step (office): submit the job"). */
  stepParts: { heading: string; start: number }[];
  /** "handbook" = steps copied word for word from the handbook sections; "ai" = combined by the AI (scenarios). */
  stepsFrom: "handbook" | "ai" | null;
  source: AssistantSource | null;
  sources: AssistantSource[];
  notCovered: boolean;
  askWho: string;
  actions: AssistantAction[];
  /** Warranty scenarios: the brand's row from the brand table, shown as-is (not reworded by the AI). */
  brandFacts?: { brand: string; term: string; labour: string; claimWindow: string; returnRule: string; preApproval: boolean } | null;
};

export type AssistantRequest = {
  intent: "check" | "how" | "chat";
  templateId?: string;
  sectionId?: string;
  values: Record<string, FieldValue>;
  job?: { jobNumber?: string; address?: string; clientName?: string; description?: string };
  messages?: AssistantTurn[];
  /** Office sessions also search the office-only handbook pages. */
  admin?: boolean;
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

/** Job equipment that changes the signage list. Unknown stays undefined. */
export function equipmentFlags(templateId: string | undefined, values: Record<string, FieldValue>, description = ""): SignageFlags {
  const template = templateId ? getTemplate(templateId) : undefined;
  const text = description.toLowerCase();
  const flags: SignageFlags = {};
  if (template && template.kind !== "form") {
    flags.pv = template.features.includes("pv");
    flags.battery = template.features.includes("battery");
  } else if (template?.features.length) {
    flags.pv = template.features.includes("pv");
    flags.battery = template.features.includes("battery");
  } else {
    if (/\bbattery|\bkwh\b|powerwall|bess/.test(text)) flags.battery = true;
    if (/\bsolar|\bpv\b|panels?\b|kw\b/.test(text)) flags.pv = true;
  }
  const phases = values.inverterPhases?.value || "";
  if (phases === "3" || /three[- ]phase|3[- ]phase/.test(text)) flags.threePhase = true;
  else if (phases === "1" || /single[- ]phase/.test(text)) flags.threePhase = false;
  const backup = (values.backupCircuits?.value || "").trim();
  if (backup && backup !== "na") flags.backup = true;
  if (/rooftop (dc )?isolator/.test(text)) flags.rooftopIsolator = !/no rooftop/.test(text);
  return flags;
}

/** The curated signage list as prompt text, grouped by location, filtered to the job's equipment. */
export function signageText(flags: SignageFlags): string {
  const ref = signageReference();
  const signs = signsFor(flags);
  const out: string[] = [];
  for (const [loc, label] of Object.entries(ref.locations)) {
    const rows = signs.filter((sign) => sign.location === loc);
    if (!rows.length) continue;
    out.push(`## ${label}`);
    for (const sign of rows) {
      const cond = sign.when?.length ? ` [only if: ${sign.when.join(", ")}]` : "";
      const unsure = sign.confidence === "check" ? ` (CONFIRM WORDING${sign.note ? `: ${sign.note}` : ""})` : "";
      out.push(`- "${sign.wording}" — ${sign.where} — ${sign.clause}${cond}${unsure}`);
    }
  }
  return out.join("\n");
}

const WARRANTY_Q = /warrant|faulty|fault code|error code|not working|stopped working|dead inverter|\brma\b|replace(ment)?\b|claim/i;

export function isWarrantyQuestion(text: string, templateId?: string): boolean {
  return templateId === "warranty-claim" || WARRANTY_Q.test(text);
}

/** Forms the app has (the assistant may offer to open the Warranty Claim form). */
export function formsText(): string {
  return FORMS.map((f) => `${f.template.id}: ${f.groupName}${f.variant ? ` (${f.variant})` : ""}`).join("; ");
}

/** What the Warranty Claim form records (labels of the tests and photos sections), for on-site scenario steps. */
export function warrantyFormText(): string {
  const parts: string[] = [];
  for (const sec of sectionsFor("warranty-claim")) {
    if (!["wc-equipment", "wc-tests", "wc-photos"].includes(sec.id)) continue;
    const labels = sec.fields.filter((f) => f.required !== false).map((f) => f.label);
    parts.push(`${sec.title}: ${[...new Set(labels)].join(", ")}`);
  }
  return parts.join("\n");
}

export function parseAssistant(raw: string, allowed: Set<string>, sources: Chunk[] = [], allowForms: Set<string> = new Set(), question = ""): AssistantResult {
  let parsed: Record<string, unknown>;
  const empty: AssistantResult = { reply: "I could not read a result. Try again.", flags: [], steps: [], stepParts: [], stepsFrom: null, source: null, sources: [], notCovered: false, askWho: "", actions: [] };
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim()) as Record<string, unknown>;
  } catch {
    return empty;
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
  const steps = Array.isArray(parsed.steps)
    ? parsed.steps
        .map((x) => (typeof x === "string" ? x : x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string" ? String((x as { text: string }).text) : ""))
        .map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim().slice(0, 600))
        .filter(Boolean)
        .slice(0, 30)
    : [];
  const wanted = [...(Array.isArray(parsed.sources) ? parsed.sources : []), ...(parsed.source ? [parsed.source] : [])] as { slug?: unknown; anchor?: unknown }[];
  const picked: Chunk[] = [];
  for (const w of wanted) {
    if (!w || typeof w.slug !== "string") continue;
    const hit = sources.find((c) => c.slug === w.slug && c.anchor === w.anchor) || (w.anchor ? undefined : sources.find((c) => c.slug === w.slug));
    if (hit && !picked.includes(hit)) picked.push(hit);
  }
  // The model sometimes answers a plain how-to in prose: fall back to the best-matching step-by-step section.
  const howQ = /\b(how (do|to|should|can) (i|we|you)|how to|steps? (to|for)|process for|what('s| is) the process)\b/i.test(question);
  if (!picked.length && !steps.length && parsed.notCovered !== true && howQ) {
    const best = sources.find((c) => /step by step|how to/i.test(c.heading) && handbookSteps(c.text).length);
    if (best) {
      picked.push(best);
      parsed.kind = "howto";
    }
  }
  const toSrc = (c: Chunk): AssistantSource => ({ slug: c.slug, anchor: c.anchor, title: c.title, heading: c.heading });
  let stepsOut = steps;
  let stepParts: { heading: string; start: number }[] = [];
  let stepsFrom: AssistantResult["stepsFrom"] = steps.length ? "ai" : null;
  if (parsed.kind === "howto" && picked.length && picked.every((c) => c.slug === picked[0].slug && /step by step/i.test(c.heading)) && !/\b(office|admin|installer|on site|electrician|nominee|create|submit|set ?up)\b/i.test(question)) {
    // The whole job: every step-by-step section of that page, in page order (e.g. office creates, installer on site, office lodges).
    const all = sources.filter((c) => c.slug === picked[0].slug && /step by step/i.test(c.heading)).sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0));
    if (all.length > picked.length) picked.splice(0, picked.length, ...all);
  }
  if (parsed.kind === "howto" && picked.length) {
    // How-to: the steps are the handbook's own numbered steps, word for word, in order (no AI rewording).
    const fromBook: string[] = [];
    const parts: { heading: string; start: number }[] = [];
    for (const c of picked.slice(0, 4)) {
      const items = handbookSteps(c.text);
      if (!items.length) continue;
      parts.push({ heading: c.heading, start: fromBook.length });
      fromBook.push(...items);
    }
    if (fromBook.length) {
      stepsOut = fromBook;
      stepParts = parts;
      stepsFrom = "handbook";
    }
  }
  const actions: AssistantAction[] = [];
  if (Array.isArray(parsed.actions)) {
    for (const a of parsed.actions) {
      const row = a as { type?: unknown; templateId?: unknown };
      if (row?.type === "open_form" && typeof row.templateId === "string" && allowForms.has(row.templateId) && !actions.some((x) => x.templateId === row.templateId)) {
        actions.push({ type: "open_form", templateId: row.templateId, label: row.templateId === "warranty-claim" ? "Open Warranty Claim form for this job" : `Open form` });
      }
    }
  }
  return {
    reply,
    flags,
    steps: stepsOut,
    stepParts,
    stepsFrom,
    source: picked[0] ? toSrc(picked[0]) : null,
    sources: picked.slice(0, 4).map(toSrc),
    notCovered: parsed.notCovered === true,
    askWho: typeof parsed.askWho === "string" ? parsed.askWho.trim().slice(0, 300) : "",
    actions,
  };
}

/** The numbered steps of a handbook section, as plain text (sub-points kept with their step). */
export function handbookSteps(md: string): string[] {
  const out: string[] = [];
  const sub = (items: ListItem[]): string => items.map((i) => plain(i.text) + (i.children.length ? ` (${sub(i.children)})` : "")).join("; ");
  for (const b of parseMarkdown(md)) {
    if (b.type !== "list" || !b.ordered) continue;
    for (const it of b.items) {
      const t = plain(it.text).trim();
      out.push(it.children.length ? `${t}${/[.!?:]$/.test(t) ? "" : "."} ${sub(it.children)}` : t);
    }
  }
  return out.slice(0, 40);
}

async function handbookExcerpts(question: string, admin: boolean, warranty: boolean): Promise<Chunk[]> {
  if (!question.trim()) return [];
  try {
    return await hb("context", question, admin, warranty ? ["warranty-claims", "manufacturer-playbook"] : []);
  } catch {
    return [];
  }
}

export async function runAssistant(input: AssistantRequest, fetchImpl: typeof fetch = fetch): Promise<AssistantResult> {
  const key = readEnv("OPENAI_API_KEY");
  if (!key) {
    const error = new Error("AI needs an OpenAI key on the server.");
    (error as Error & { status: number }).status = 503;
    throw error;
  }
  const templateId = input.templateId || "";
  const readings = templateId ? readingLines(templateId, input.values) : [];
  const allowed = new Set(templateId ? flattenFields(templateId, input.values).map((flat) => flat.id) : []);
  const rules = templateId
    ? issuesForDraft({ templateId, values: input.values, signage: {} }, "none")
        .filter((issue) => issue.kind === "warning")
        .map((issue) => `${issue.label}: ${issue.message}`)
    : [];
  const guidance = templateId ? guidanceText(templateId, input.sectionId) : "";
  const form = templateId ? getForm(templateId) : undefined;
  const flags = equipmentFlags(templateId, input.values, input.job?.description || "");
  const ref = signageReference();
  const question = [...(input.messages || [])].reverse().find((t) => t.role === "user")?.content || "";
  const warranty = input.intent !== "check" && isWarrantyQuestion(question, templateId);
  const excerpts = input.intent === "check" ? [] : await handbookExcerpts(question, !!input.admin, warranty);
  const allowForms = new Set(warranty ? ["warranty-claim"] : []);
  const system = [
    "You help a licensed electrician commissioning solar and batteries in Western Australia.",
    "Standards in view: AS/NZS 3000, AS/NZS 3008, AS/NZS 5033, AS/NZS 4777.1, AS/NZS 4777.2, AS/NZS 5139, AS/NZS 3017, and WA network practice.",
    GUIDANCE_DISCLAIMER,
    "Never change, invent, or overwrite a recorded result. Range warnings supplied to you are the source of truth for out-of-range numbers.",
    "Each reading may carry 'expected' (limits calculated from the data plates: expected string Voc ±5%, 1.25 × Isc, inverter max DC V, MPPT window, battery voltage window) and 'source' (where a pre-filled value came from). Compare measured readings with the expected values. Values marked 'Calculated from data plate' are calculations, not measurements.",
    "Return JSON only: {\"reply\":\"plain English\",\"flags\":[{\"id\":\"field id\",\"label\":\"name\",\"reason\":\"why it looks wrong\",\"recheck\":\"what to do again\"}]}",
    "flags only for readings that are unacceptable or suspicious. Use only ids from the readings list. If nothing is wrong, flags is empty.",
    "For how-to answers, follow the app guidance below, include the safety line, and say this is guidance.",
    form ? `Current form: ${form.groupName}${form.variant ? ` (${form.variant})` : ""}. ${form.assistantContext}` : "No form is open. Answer about the job or the rules.",
    `Job equipment (from the form and job notes; unknown if missing): ${JSON.stringify(flags)}.`,
    "SIGNAGE: when asked about stickers, labels or signs, answer ONLY from the SIGNAGE REFERENCE below. Give a short checklist grouped by location (main switchboard, meter box, distribution board, inverter, DC isolators, AC isolator, battery, cable runs, shutdown procedure, emergency contact). Quote the exact wording in capitals and cite the standard/clause in brackets. Leave out signs whose conditions do not apply to this job's equipment; if equipment is unknown (for example rooftop isolator, backup circuits), say 'if fitted'. Where an item is marked CONFIRM WORDING, add '(confirm wording)'. End with one line: " + ref.verifyNote,
    "SIGNAGE REFERENCE (" + ref.version + "; " + ref.sources.join("; ") + "):",
    signageText(flags),
    "In chat answers, keep it short and practical for an installer on a phone. Put the answer in reply; flags only for recorded readings.",
    "",
    "HANDBOOK: questions about how Infinity does things (lodging NOC/ESC, GreenDeal, job steps, prices, suppliers, who approves what, safety, warranty process) are answered ONLY from the HANDBOOK EXCERPTS below, never from general knowledge.",
    "For a how-to question (how do I / how to / steps to …) answered by the handbook: set \"kind\": \"howto\" and list in \"sources\" (in order) every handbook section ({\"slug\",\"anchor\"} exactly as in the excerpt headers) whose numbered steps make up the whole job. If the handbook splits the job between people (e.g. office creates the job, installer on site, office submits), list each of those step-by-step sections in that order. The app shows those sections' numbered steps word for word, so leave \"steps\" empty. \"reply\" is then two or three short lines: what it is, the deadlines, and who does what (e.g. 'Electrician drafts, nominee lodges within 3 days').",
    "Never put numbered steps in \"reply\".",
    "If the excerpts do not cover the question (anything that is not about the open form's readings, the signage list or something in the excerpts, e.g. a task the handbook has no section for), you MUST set \"notCovered\": true, start the reply with 'The handbook doesn't cover this.', say plainly the handbook does not cover it, and set \"askWho\" to who to ask according to the decision-rights / who-to-call excerpts. Never guess a price, limit or name that is not in the excerpts. Items marked GAP or TBD are not confirmed: say so.",
    warranty
      ? [
          "WARRANTY SCENARIO: when a tech asks what to do about a faulty or 'still under warranty' unit, combine the handbook warranty process (warranty-claims excerpts), the BRAND TABLE and the Warranty Claim form below. Give numbered on-site steps in \"steps\": (1) check the install date and serial/model on the data plate against the brand's term (say the term, and labour coverage for that brand, e.g. Fronius labour only years 1-5); (2) the evidence to capture for that brand (brand evidence plus the form's photos); (3) the test readings to take (from the form: per-string Voc, polarity, insulation resistance, AC terminal voltage, N-E, battery DC where relevant); (4) what to tell the customer / what not to promise, and the claim window or RMA rule; (5) fill in the Warranty Claim form. Cite the handbook section in \"source\". Set \"kind\": \"scenario\", cite the sections used in \"sources\", and add \"actions\": [{\"type\":\"open_form\",\"templateId\":\"warranty-claim\"}]. Step 1 must state the brand's term AND its labour coverage (which years labour is covered, e.g. Fronius labour years 1-5 only, and what the manufacturer pays us). Include the claim window / RMA rule and the faulty-unit return deadline. Use only facts in the excerpts and brand table. Do not promise the customer a free replacement before the manufacturer approves. Keep \"reply\" to one or two lines (the steps carry the detail).",
          "BRAND TABLE (from the manufacturer playbook where uploaded; prefer the MANUFACTURER PLAYBOOK excerpts for brand details):",
          brandTableText(),
          "WARRANTY CLAIM FORM records:",
          warrantyFormText(),
        ].join("\n")
      : "",
    `APP FORMS: ${formsText()}.`,
    "Return JSON only: {\"reply\":\"…\",\"flags\":[…],\"kind\":\"howto|scenario|info\",\"steps\":[\"…\"],\"sources\":[{\"slug\":\"…\",\"anchor\":\"…\"}],\"notCovered\":false,\"askWho\":\"\",\"actions\":[]}. For kind info (a fact such as who approves a discount) cite the section in sources and leave steps empty.",
    "HANDBOOK EXCERPTS (slug#anchor, then text):",
    excerpts.length ? excerpts.map((c) => `=== ${c.slug}#${c.anchor} | ${c.title} > ${c.heading}\n${c.text}`).join("\n\n") : "(none found)",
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
      temperature: 0,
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
  const result = parseAssistant(body.choices?.[0]?.message?.content || "{}", allowed, excerpts, allowForms, question);
  if (warranty && !result.sources.length && excerpts.length) {
    // Scenario answers always link the section they lean on: the brand's playbook section, else the warranty process.
    const brand = question.match(/\b(fronius|sma|sungrow|goodwe|huawei|solaredge|enphase|growatt|solis|foxess|sofar|sigenergy|alpha\s*ess|redback|tesla|powerwall|istore|delta|fimer|saj|byd|pylontech)\b/i)?.[1];
    const c =
      (brand && excerpts.find((x) => x.slug === "manufacturer-playbook" && new RegExp(brand, "i").test(x.heading))) ||
      excerpts.find((x) => x.slug === "warranty-claims" && /stage 2/i.test(x.heading)) ||
      excerpts.find((x) => x.slug === "warranty-claims");
    if (c) result.sources = [{ slug: c.slug, anchor: c.anchor, title: c.title, heading: c.heading }];
    result.source = result.sources[0] || null;
  }
  if (warranty) {
    const words = question.split(/[^A-Za-z0-9-]+/).filter((w) => w.length > 2);
    const b = words.map((w) => brandFor(w)).find(Boolean) || brandFor(question);
    if (b) result.brandFacts = { brand: b.name, term: b.termText, labour: b.labour, claimWindow: b.claimWindowText, returnRule: b.returnRule || "", preApproval: !!b.preApproval };
  }
  const tidyShort = () => {
    if (result.reply.length >= 60 || !result.steps.length) return;
    result.reply = result.brandFacts
      ? `${result.brandFacts.brand} warranty: do these steps on site before promising anything. Term and labour cover from the brand table are below.`
      : result.reply;
  };
  // The numbered steps carry the detail: keep the reply to its summary.
  if (result.steps.length) {
    const short = result.reply
      .replace(/\s*(follow these steps:)?\s*\(1\)[\s\S]*$/i, "")
      .split("\n")
      .filter((l) => !/^\s*\d+[.)]\s/.test(l))
      .join("\n")
      .replace(/[,:]\s*$/, ".")
      .trim();
    if (short.length > 15) result.reply = short;
    if (result.reply.length > 320) result.reply = (result.reply.match(/^(.+?[.!?])\s+(.+?[.!?])(\s|$)/s)?.slice(1, 3).join(" ") || result.reply).trim();
  }
  tidyShort();
  // A warranty scenario always offers the Warranty Claim form (prefilled with the open job).
  if (warranty && !result.notCovered && !result.actions.length && (result.steps.length || /warrant/i.test(question))) {
    result.actions.push({ type: "open_form", templateId: "warranty-claim", label: "Open Warranty Claim form for this job" });
  }
  return result;
}
