import { withSession } from "@/lib/http";
import { st } from "@/lib/stock/store";

/** Van/tool check photos (signed-in staff only). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const photo = await st("getPhoto", id);
    if (!photo) return Response.json({ error: "Photo not found." }, { status: 404 });
    const bytes = Uint8Array.from(atob(photo.base64), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=86400" } });
  });
}
