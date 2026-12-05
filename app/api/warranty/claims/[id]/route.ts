import { guarded } from "@/lib/http";
import { warrantyActor } from "@/lib/warranty/auth";
import { claimView } from "@/lib/warranty/flow";
import { wc } from "@/lib/warranty/store";
import { businessDaysSince } from "@/lib/warranty/time";

/** GET /api/warranty/claims/:id: one claim (JSON v1 + status + history + links). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return guarded(async () => {
    warrantyActor(request);
    const { id } = await ctx.params;
    const record = await wc("get", id);
    if (!record) return Response.json({ error: "Claim not found." }, { status: 404 });
    const days = businessDaysSince(record.updatedAt);
    return Response.json({ ...claimView(record, new URL(request.url).origin), businessDaysSinceUpdate: days, overdue: record.status !== "closed" && days > 10 }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
