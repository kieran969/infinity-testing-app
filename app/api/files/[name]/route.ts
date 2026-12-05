import { withSession } from "@/lib/http";
import { getSheetObject } from "@/lib/storage";

export async function GET(request: Request, ctx: { params: Promise<{ name: string }> }) {
  return withSession(request, async () => {
    const { name } = await ctx.params;
    if (!/^[\w.-]+\.pdf$/.test(name)) return Response.json({ error: "File not found." }, { status: 404 });
    const file = await getSheetObject(name);
    if (!file) return Response.json({ error: "File not found." }, { status: 404 });
    return new Response(Buffer.from(file.bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"` },
    });
  });
}
