import { createHash } from "crypto";
import { rateLimit, runAssistant, type AssistantRequest } from "@/lib/assistant";
import { withSession } from "@/lib/http";

export async function POST(request: Request) {
  return withSession(request, async () => {
    const key = createHash("sha256").update(request.headers.get("cookie") || "anon").digest("hex").slice(0, 16);
    if (!rateLimit(key)) {
      return Response.json({ error: "Too many questions. Wait a few minutes and try again." }, { status: 429 });
    }
    const body = (await request.json()) as AssistantRequest;
    if (!body?.templateId || !body.intent) {
      return Response.json({ error: "Say what you want checked." }, { status: 400 });
    }
    try {
      const result = await runAssistant({
        intent: body.intent,
        templateId: body.templateId,
        sectionId: body.sectionId,
        values: body.values || {},
        job: body.job,
        messages: (body.messages || []).slice(-6),
      });
      return Response.json(result);
    } catch (error) {
      const status = (error as { status?: number }).status || 500;
      const message = error instanceof Error ? error.message : "The assistant failed.";
      return Response.json({ error: message }, { status });
    }
  });
}
