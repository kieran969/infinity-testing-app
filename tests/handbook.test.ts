import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cookieName, sessionCookie } from "@/lib/auth";
import { accountById } from "@/lib/accounts";
import { parseMarkdown, safeHref } from "@/lib/handbook/markdown";
import { chunkPage } from "@/lib/handbook/search";
import { HandbookCore } from "@/lib/handbook/core";
import { useLocalHandbook } from "@/lib/handbook/store";
import type { SqlLike } from "@/lib/timesheets/core";
import { parseAssistant, resetRateLimit, runAssistant } from "@/lib/assistant";
import { renderHandbook } from "@/lib/pdf/handbook";
import { stepCommand } from "@/lib/client/voice";
import { GET as listGET } from "@/app/api/handbook/route";
import { GET as pageGET } from "@/app/api/handbook/[slug]/route";
import { GET as searchGET } from "@/app/api/handbook/search/route";
import { GET as pdfGET } from "@/app/api/handbook/pdf/route";
import { POST as uploadPOST } from "@/app/api/admin/handbook/route";
import { POST as transcribePOST } from "@/app/api/assistant/transcribe/route";

function sqlite(): SqlLike {
  const db = new DatabaseSync(":memory:");
  return {
    all: (q, ...p) => db.prepare(q).all(...(p as never[])) as never,
    run: (q, ...p) => {
      if (!p.length && /^\s*CREATE/i.test(q)) {
        db.exec(q);
        return { changes: 0 };
      }
      const r = db.prepare(q).run(...(p as never[]));
      return { changes: Number(r.changes) };
    },
  };
}

// Fake pages only (the real handbook is never in the repo).
const NOC = `# Lodging a sample notice

Intro line.

## Step by step (electrician + office)

1. Electrician: finish the tests and fill in the sample form.
2. Electrician: lodge the notice **within 3 days** of completion.
   - Sub point kept with step 2.
3. Office: email the certificate to the customer within 28 days.

## Who does what

| Who | Does what | Deadline |
|---|---|---|
| Electrician | Lodges | 3 days |
| Office | Emails certificate | 28 days |
`;
const GD = `# Lodging a sample portal job

## Step by step (office): create the job

1. Office: create the job.

## Step by step (installer on site): the app

1. Installer: take the photos.

## Step by step (office): submit the job

1. Office: submit it.
`;
const RIGHTS = `# Decision rights

## Who to call for what (in use today)

- Discounts up to $X: the office manager approves. Over that: the owner.
- Anything else: ask the office.
`;
const SECRET = `# Questions checklist\n\n## Open questions\n\n- Office-only item about the sample insurer.\n`;

const pages = [
  { slug: "lodging-sample", title: "Lodging a sample notice", md: NOC, adminOnly: false, order: 0 },
  { slug: "decision-rights", title: "Decision rights", md: RIGHTS, adminOnly: false, order: 1 },
  { slug: "lodging-portal", title: "Lodging a sample portal job", md: GD, adminOnly: false, order: 3 },
  { slug: "questions-checklist", title: "Questions checklist", md: SECRET, adminOnly: true, order: 2 },
];

describe("handbook markdown", () => {
  it("parses headings with ids, nested ordered lists and tables; links stay safe", () => {
    const b = parseMarkdown(NOC);
    expect(b[0]).toMatchObject({ type: "h", level: 1 });
    const list = b.find((x) => x.type === "list") as { items: { text: string; children: unknown[] }[]; ordered: boolean };
    expect(list.ordered).toBe(true);
    expect(list.items.length).toBe(3);
    expect(list.items[1].children.length).toBe(1);
    const table = b.find((x) => x.type === "table") as { head: string[]; rows: string[][] };
    expect(table.head).toEqual(["Who", "Does what", "Deadline"]);
    expect(table.rows.length).toBe(2);
    expect(safeHref("lodging-noc-esc.md")).toBe("/handbook/lodging-noc-esc");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    const chunks = chunkPage(pages[0]);
    const ids = b.filter((x) => x.type === "h").map((x) => (x as { id: string }).id);
    for (const c of chunks.filter((c) => c.anchor)) expect(ids).toContain(c.anchor);
  });

  it("the example page in the repo is fake and parses", () => {
    const md = readFileSync("config/handbook/example.md", "utf8");
    expect(md).toMatch(/fake example/i);
    expect(parseMarkdown(md).some((x) => x.type === "table")).toBe(true);
  });
});

describe("handbook store + routes", () => {
  let core: HandbookCore;
  const staff = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("sam-example")!)}` });
  const admin = () => ({ cookie: `${cookieName()}=${sessionCookie(accountById("kim-admin")!)}` });
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    resetRateLimit();
    process.env.APP_SESSION_SECRET = "test-session-secret";
    process.env.STAFF_ACCOUNTS = JSON.stringify([
      { id: "sam-example", name: "Sam Example", role: "staff", timesheet: true, mobile: "", pin: "111111" },
      { id: "kim-admin", name: "Kim Admin", role: "admin", timesheet: false, mobile: "", pin: "999999" },
    ]);
    core = new HandbookCore(sqlite(), () => new Date("2026-12-05T02:00:00Z"));
    useLocalHandbook(core);
  });
  afterEach(() => {
    useLocalHandbook(null);
    globalThis.fetch = realFetch;
    for (const k of ["APP_SESSION_SECRET", "STAFF_ACCOUNTS", "OPENAI_API_KEY"]) delete process.env[k];
  });
  const upload = (body: unknown, headers = admin()) =>
    uploadPOST(new Request("https://app.test/x", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }));

  it("upload is admin only and validated; staff never see the office-only checklist", async () => {
    expect((await upload({ pages }, staff())).status).toBe(403);
    expect((await upload({ pages: [{ slug: "Bad Slug", md: "x" }] })).status).toBe(422);
    expect((await upload({ pages })).status).toBe(200);
    const list = async (h: Record<string, string>) => ((await (await listGET(new Request("https://app.test/api/handbook", { headers: h }))).json()) as { pages: { slug: string }[] }).pages.map((p) => p.slug);
    expect(await list(staff())).toEqual(["lodging-sample", "decision-rights", "lodging-portal"]);
    expect(await list(admin())).toContain("questions-checklist");
    const get = (slug: string, h: Record<string, string>) => pageGET(new Request("https://app.test/x", { headers: h }), { params: Promise.resolve({ slug }) });
    expect((await get("questions-checklist", staff())).status).toBe(404);
    expect((await get("questions-checklist", admin())).status).toBe(200);
    expect((await listGET(new Request("https://app.test/api/handbook"))).status).toBe(401);
    const s = (await (await searchGET(new Request("https://app.test/api/handbook/search?q=insurer", { headers: staff() }))).json()) as { hits: unknown[] };
    expect(s.hits.length).toBe(0);
  });

  it("search finds the how-to and who approves; the assistant context carries the step sections and decision rights", async () => {
    await upload({ pages });
    const how = core.search("how do I lodge the sample notice", false);
    expect(how[0].slug).toBe("lodging-sample");
    expect(how[0].heading).toMatch(/Step by step/);
    expect(core.search("who approves a discount", false)[0].slug).toBe("decision-rights");
    const ctx = core.context("how do I lodge the sample notice", false);
    expect(ctx.map((c) => c.heading)).toEqual(expect.arrayContaining(["Step by step (electrician + office)", "Who does what", "Who to call for what (in use today)"]));
  });

  it("full handbook PDF renders", async () => {
    await upload({ pages });
    const res = await pdfGET(new Request("https://app.test/x", { headers: staff() }));
    expect(res.status).toBe(200);
    expect(Buffer.from(new Uint8Array(await res.arrayBuffer()).slice(0, 4)).toString()).toBe("%PDF");
    const direct = await renderHandbook(pages, new Date());
    expect(direct.length).toBeGreaterThan(1000);
  });

  it("assistant: handbook excerpts go in the prompt; steps, source and the warranty form action come back validated", async () => {
    await upload({ pages });
    process.env.OPENAI_API_KEY = "sk-test";
    let prompt = "";
    const fake = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      prompt = JSON.parse(String(init?.body)).messages[0].content;
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                reply: "Lodge within 3 days.",
                flags: [],
                steps: ["1. Electrician: finish the tests.", "Electrician: lodge within 3 days.", "Office: email the certificate within 28 days."],
                source: { slug: "lodging-sample", anchor: "step-by-step-electrician-office" },
                actions: [{ type: "open_form", templateId: "warranty-claim" }, { type: "open_form", templateId: "evil" }],
              }),
            },
          },
        ],
      });
    }) as typeof fetch;
    const r = await runAssistant({ intent: "chat", values: {}, messages: [{ role: "user", content: "how do I lodge the sample notice" }] }, fake);
    expect(prompt).toContain("=== lodging-sample#step-by-step-electrician-office");
    expect(prompt).toContain("Who to call for what");
    expect(prompt).not.toContain("Office-only item");
    expect(r.steps).toEqual(["Electrician: finish the tests.", "Electrician: lodge within 3 days.", "Office: email the certificate within 28 days."]);
    expect(r.source).toMatchObject({ slug: "lodging-sample", anchor: "step-by-step-electrician-office" });
    expect(r.actions).toEqual([]); // not a warranty question: no form button
    const w = await runAssistant({ intent: "chat", values: {}, messages: [{ role: "user", content: "the customer has a Fronius inverter and says it's still under warranty, what should I do?" }] }, fake);
    expect(prompt).toContain("BRAND TABLE");
    expect(prompt).toMatch(/Fronius: .*labour covered in years 1-5 only/);
    expect(w.actions).toEqual([{ type: "open_form", templateId: "warranty-claim", label: "Open Warranty Claim form for this job" }]);
    expect(parseAssistant('{"reply":"x","source":{"slug":"made-up"}}', new Set(), []).source).toBeNull();
    // How-to: the steps are the handbook's own numbered steps, word for word (the AI's wording is ignored).
    const ctx = core.context("how do I lodge the sample notice", false);
    const how = parseAssistant(
      JSON.stringify({ reply: "Lodge within 3 days.", kind: "howto", steps: ["made up step"], sources: [{ slug: "lodging-sample", anchor: "step-by-step-electrician-office" }] }),
      new Set(),
      ctx,
      new Set(),
      "how do I lodge the sample notice",
    );
    expect(how.stepsFrom).toBe("handbook");
    expect(how.steps).toEqual([
      "Electrician: finish the tests and fill in the sample form.",
      "Electrician: lodge the notice within 3 days of completion. Sub point kept with step 2.",
      "Office: email the certificate to the customer within 28 days.",
    ]);
    // The AI picked only some parts of a whole job: every step-by-step part of that page, in page order.
    const gctx = core.context("how do I lodge a portal job", false);
    const gd = parseAssistant(
      JSON.stringify({ reply: "x", kind: "howto", sources: [{ slug: "lodging-portal", anchor: "step-by-step-office-submit-the-job" }, { slug: "lodging-portal", anchor: "step-by-step-installer-on-site-the-app" }] }),
      new Set(),
      gctx,
      new Set(),
      "how do I lodge a portal job",
    );
    expect(gd.steps).toEqual(["Office: create the job.", "Installer: take the photos.", "Office: submit it."]);
    // No sources from the model on a how-to question: the best step-by-step section is used.
    expect(parseAssistant('{"reply":"Prose answer."}', new Set(), ctx, new Set(), "how do I lodge the sample notice").stepsFrom).toBe("handbook");
  });

  it("voice: transcribe forwards the clip to OpenAI (key server-side only); step commands", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const seen: { url: string; model: string; file: string }[] = [];
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const f = init?.body as FormData;
      seen.push({ url: String(url), model: String(f.get("model")), file: (f.get("file") as File).name });
      return Response.json({ text: "How do I lodge a NOC?" });
    }) as typeof fetch;
    const form = new FormData();
    form.append("audio", new Blob([new Uint8Array(2000)], { type: "audio/mp4" }), "clip.m4a");
    const res = await transcribePOST(new Request("https://app.test/x", { method: "POST", headers: staff(), body: form }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { text: string }).text).toBe("How do I lodge a NOC?");
    expect(seen[0]).toMatchObject({ url: "https://api.openai.com/v1/audio/transcriptions", model: "gpt-4o-mini-transcribe", file: "speech.m4a" });
    expect((await transcribePOST(new Request("https://app.test/x", { method: "POST", body: form }))).status).toBe(401);
    expect(stepCommand("Next.")).toBe("next");
    expect(stepCommand("can you repeat that")).toBe("repeat");
    expect(stepCommand("stop")).toBe("stop");
    expect(stepCommand("hmm")).toBeNull();
  });
});
