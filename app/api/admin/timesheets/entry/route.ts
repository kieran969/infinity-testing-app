import { withAdmin } from "@/lib/http";
import { ts } from "@/lib/timesheets/store";

/** Office edit of one person's day. Reason required; before/after kept in the audit trail. */
export async function POST(request: Request) {
  return withAdmin(request, async (session) => {
    const b = (await request.json().catch(() => ({}))) as { staffId?: string; day?: string; start?: string; end?: string; breakMinutes?: number; note?: string; reason?: string };
    const entry = await ts("editEntry", `${session.name} (${session.staffId})`, String(b.staffId || ""), String(b.day || ""), { start: b.start || null, end: b.end || null, breakMinutes: b.breakMinutes ?? 0, note: b.note ?? null }, String(b.reason || ""));
    return Response.json({ ok: true, entry });
  });
}
