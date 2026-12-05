import { withAdmin } from "@/lib/http";
import { cancel, decide, resyncSm8 } from "@/lib/timesheets/flow";
import { ValidationError } from "@/lib/timesheets/types";

/** Approve / decline a pending request, or cancel any leave (undoes the ServiceM8 block when that is on). */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withAdmin(request, async (session) => {
    const { id } = await ctx.params;
    const b = (await request.json().catch(() => ({}))) as { decision?: string; note?: string };
    const actor = `${session.name} (${session.staffId})`;
    if (b.decision === "approved" || b.decision === "declined") return Response.json({ ok: true, leave: await decide(actor, Number(id), b.decision, b.note) });
    if (b.decision === "cancelled") return Response.json({ ok: true, leave: await cancel(actor, true, Number(id), b.note) });
    if (b.decision === "resync") return Response.json({ ok: true, leave: await resyncSm8(Number(id)) });
    throw new ValidationError({ decision: "Approve, decline or cancel." });
  });
}
