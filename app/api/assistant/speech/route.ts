import { createHash } from "crypto";
import { rateLimit } from "@/lib/assistant";
import { withSession } from "@/lib/http";
import { speakable, speech } from "@/lib/voice";

/** POST {text} → audio/mpeg. Signed-in staff only. */
export async function POST(request: Request) {
  return withSession(request, async () => {
    const key = "s:" + createHash("sha256").update(request.headers.get("cookie") || "anon").digest("hex").slice(0, 16);
    if (!rateLimit(key, Date.now(), 120)) return Response.json({ error: "Too many read-alouds. Wait a few minutes." }, { status: 429 });
    const body = (await request.json().catch(() => null)) as { text?: string } | null;
    const text = speakable(String(body?.text || "")).slice(0, 2000);
    if (!text) return Response.json({ error: "Nothing to read." }, { status: 400 });
    const mp3 = await speech(text);
    return new Response(mp3, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=3600" } });
  });
}
