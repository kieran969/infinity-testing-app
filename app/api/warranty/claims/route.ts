import { guarded } from "@/lib/http";
import { warrantyActor } from "@/lib/warranty/auth";
import { claimView } from "@/lib/warranty/flow";
import { wc } from "@/lib/warranty/store";
import { businessDaysSince } from "@/lib/warranty/time";

/**
 * GET /api/warranty/claims?status=new|open|all&since=<ISO>
 * Auth: Authorization: Bearer <WARRANTY_BOT_TOKEN>, or an office/admin session.
 */
export async function GET(request: Request) {
  return guarded(async () => {
    warrantyActor(request);
    const url = new URL(request.url);
    const status = (url.searchParams.get("status") || "open").toLowerCase();
    if (!["new", "open", "all"].includes(status)) return Response.json({ error: "status must be new, open or all." }, { status: 400 });
    const since = url.searchParams.get("since") || undefined;
    if (since && Number.isNaN(Date.parse(since))) return Response.json({ error: "since must be an ISO date-time." }, { status: 400 });
    const rows = await wc("list", status as "new" | "open" | "all", since);
    const origin = url.origin;
    return Response.json(
      {
        status,
        count: rows.length,
        claims: rows.map((r) => ({ ...claimView(r, origin), businessDaysSinceUpdate: businessDaysSince(r.updatedAt), overdue: r.status !== "closed" && businessDaysSince(r.updatedAt) > 10 })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}
