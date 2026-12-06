import { createHash } from "crypto";
import { isWholesalerQuestion, rateLimit, runAssistant, wholesalerResult, type AssistantRequest } from "@/lib/assistant";
import { withSession } from "@/lib/http";
import { loadBrandTable } from "@/lib/warranty/flow";

export async function POST(request: Request) {
  return withSession(request, async (session) => {
    const key = createHash("sha256").update(request.headers.get("cookie") || "anon").digest("hex").slice(0, 16);
    if (!rateLimit(key)) {
      return Response.json({ error: "Too many questions. Wait a few minutes and try again." }, { status: 429 });
    }
    const body = (await request.json()) as AssistantRequest;
    if (!body?.intent) {
      return Response.json({ error: "Say what you want checked." }, { status: 400 });
    }
    const last = [...(body.messages || [])].reverse().find((t) => t.role !== "assistant")?.content || "";
    if (body.intent === "chat" && isWholesalerQuestion(String(last))) return Response.json(wholesalerResult());
    try {
      await loadBrandTable();
      const result = await runAssistant({
        intent: body.intent,
        templateId: body.templateId || undefined,
        sectionId: body.sectionId,
        values: body.values || {},
        job: body.job,
        messages: (body.messages || []).slice(-6).map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: String(t.content || "").slice(0, 2000) })),
        admin: session.role === "admin",
      });
      return Response.json(result);
    } catch (error) {
      const status = (error as { status?: number }).status || 500;
      const message = error instanceof Error ? error.message : "The assistant failed.";
      return Response.json({ error: message }, { status });
    }
  });
}
