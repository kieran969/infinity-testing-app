import { guarded } from "@/lib/http";
import { site } from "@/lib/site/store";
import { st } from "@/lib/stock/store";

/** Photos for the customer approve page: only the ones on this variation. */
export async function GET(_request: Request, ctx: { params: Promise<{ token: string; id: string }> | { token: string; id: string } }) {
  return guarded(async () => {
    const { token, id } = await ctx.params;
    const v = await site("byToken", token);
    if (!v || ![...v.photoIds, v.layout?.markupPhotoId].includes(id)) return Response.json({ error: "Not found." }, { status: 404 });
    const photo = await st("getPhoto", id);
    if (!photo) return Response.json({ error: "Not found." }, { status: 404 });
    return new Response(Uint8Array.from(atob(photo.base64), (c) => c.charCodeAt(0)), { headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=3600" } });
  });
}
