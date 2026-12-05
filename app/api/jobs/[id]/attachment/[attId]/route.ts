import { withSession } from "@/lib/http";
import { downloadAttachment } from "@/lib/servicem8/client";

export async function GET(request: Request, ctx: { params: Promise<{ id: string; attId: string }> }) {
  return withSession(request, async () => {
    const { attId } = await ctx.params;
    const file = await downloadAttachment(attId);
    return new Response(Buffer.from(file.bytes), {
      headers: {
        "Content-Type": file.contentType || "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
      },
    });
  });
}
