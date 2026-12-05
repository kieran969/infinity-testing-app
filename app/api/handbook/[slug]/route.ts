import { withSession } from "@/lib/http";
import { hb } from "@/lib/handbook/store";

export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  return withSession(request, async (s) => {
    const { slug } = await ctx.params;
    const page = await hb("get", slug, s.role === "admin");
    if (!page) return Response.json({ error: "Page not found." }, { status: 404 });
    return Response.json({ page }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
