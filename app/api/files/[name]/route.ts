import { readFile } from "fs/promises";
import path from "path";
import { withSession } from "@/lib/http";

export async function GET(request: Request, ctx: { params: Promise<{ name: string }> }) {
  return withSession(request, async () => {
    const { name } = await ctx.params;
    if (!/^[\w.-]+\.pdf$/.test(name)) return Response.json({ error: "File not found." }, { status: 404 });
    const full = path.join(process.cwd(), ".data", "uploads", name);
    const bytes = await readFile(full);
    return new Response(bytes, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"` },
    });
  });
}
