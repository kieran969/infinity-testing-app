import { guarded } from "@/lib/http";
import { publicVariation, writeBackVariation } from "@/lib/site/api";
import { site } from "@/lib/site/store";
import { st } from "@/lib/stock/store";
import { ValidationError } from "@/lib/timesheets/types";

/**
 * Customer approve link (no login). Shows only this variation; signing needs the link's token, which expires.
 * The installer shares the link from their own phone; the app never sends SMS or email to customers.
 */
const tries = new Map<string, number[]>();
function limited(key: string): boolean {
  const now = Date.now();
  const list = (tries.get(key) || []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  tries.set(key, list);
  return list.length > 20;
}

export async function GET(_request: Request, ctx: { params: Promise<{ token: string }> | { token: string } }) {
  return guarded(async () => {
    const { token } = await ctx.params;
    const v = await site("byToken", token);
    if (!v) return Response.json({ error: "This approval link has expired or is not valid. Ask your installer for a new one." }, { status: 404 });
    return Response.json({ variation: publicVariation(v) }, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> | { token: string } }) {
  return guarded(async () => {
    const { token } = await ctx.params;
    if (limited(token)) return Response.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });
    const v0 = await site("byToken", token);
    if (!v0) return Response.json({ error: "This approval link has expired or is not valid." }, { status: 404 });
    if (v0.status === "signed") return Response.json({ variation: publicVariation(v0) });
    const b = (await request.json().catch(() => null)) as { signerName?: string; signature?: { mime?: string; base64?: string }; agree?: boolean } | null;
    if (!b?.agree) throw new ValidationError({ agree: "Tick to confirm you approve." });
    if (!b.signature?.base64 || !/^image\/png$/.test(String(b.signature.mime))) throw new ValidationError({ signature: "Sign in the box." });
    const sig = await st("putPhoto", { mime: "image/png", base64: b.signature.base64 }, "customer");
    let v = await site("sign", v0.id, { signerName: String(b.signerName || ""), signaturePhotoId: sig.id, via: "link", token });
    if (!v.writeback) v = await writeBackVariation(v);
    return Response.json({ variation: publicVariation(v) });
  });
}
