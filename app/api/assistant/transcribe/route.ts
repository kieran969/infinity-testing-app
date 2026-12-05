import { createHash } from "crypto";
import { rateLimit } from "@/lib/assistant";
import { withSession } from "@/lib/http";
import { transcribe } from "@/lib/voice";

const MAX = 8 * 1024 * 1024;

/** POST multipart {audio: Blob} → {text}. Signed-in staff only; audio is not stored. */
export async function POST(request: Request) {
  return withSession(request, async () => {
    const key = "v:" + createHash("sha256").update(request.headers.get("cookie") || "anon").digest("hex").slice(0, 16);
    if (!rateLimit(key, Date.now(), 60)) return Response.json({ error: "Too many voice clips. Wait a few minutes." }, { status: 429 });
    const form = await request.formData().catch(() => null);
    const audio = form?.get("audio");
    if (!(audio instanceof Blob) || !audio.size) return Response.json({ error: "No audio." }, { status: 400 });
    if (audio.size > MAX) return Response.json({ error: "Clip too long. Keep it under a minute." }, { status: 413 });
    return Response.json({ text: await transcribe(audio) });
  });
}
