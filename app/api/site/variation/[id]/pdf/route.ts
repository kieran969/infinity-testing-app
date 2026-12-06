import { withSession } from "@/lib/http";
import { variationPdf } from "@/lib/site/api";
import { site } from "@/lib/site/store";

/** The variation / layout approval PDF (signed or draft), for staff. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const v = await site("getVariation", id);
    const bytes = await variationPdf(v);
    return new Response(bytes as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${v.kind}-${v.jobNumber}-${v.id.slice(-6)}.pdf"`, "Cache-Control": "no-store" } });
  });
}
