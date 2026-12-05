import { guarded } from "@/lib/http";
import { warrantyActor } from "@/lib/warranty/auth";
import { claimView, postStatus } from "@/lib/warranty/flow";

/**
 * POST /api/warranty/claims/:id/status {state, note?, rma?, tracking?, eta?, invoice_ref?, next_action?, event_id?}
 * Appends history, writes a ServiceM8 diary note on the claim's job, RMA → job PO field, badge off on closed,
 * office push on delivered. event_id makes a retry safe (same event_id = no second note).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return guarded(async () => {
    const actor = warrantyActor(request);
    const { id } = await ctx.params;
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return Response.json({ error: "Body must be JSON." }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Body must be a JSON object." }, { status: 400 });
    const { duplicate, entry, record } = await postStatus(id, body, actor);
    return Response.json({ ok: true, duplicate, entry, claim: claimView(record, new URL(request.url).origin) }, { status: duplicate ? 200 : 201 });
  });
}
