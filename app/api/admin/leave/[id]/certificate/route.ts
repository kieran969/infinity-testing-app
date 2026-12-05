import { withAdmin } from "@/lib/http";
import { ts } from "@/lib/timesheets/store";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withAdmin(request, async () => {
    const { id } = await ctx.params;
    const cert = await ts("certificate", Number(id));
    if (!cert) return Response.json({ error: "No certificate." }, { status: 404 });
    return new Response(Buffer.from(cert.base64, "base64"), { headers: { "Content-Type": cert.mime, "Cache-Control": "private, no-store" } });
  });
}
