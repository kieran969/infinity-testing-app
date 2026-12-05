import { withSession } from "@/lib/http";
import { cancel } from "@/lib/timesheets/flow";

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async (session) => {
    const { id } = await ctx.params;
    const leave = await cancel(session.staffId, false, Number(id));
    return Response.json({ ok: true, leave });
  });
}
