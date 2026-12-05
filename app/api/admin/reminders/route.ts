import { withAdmin } from "@/lib/http";
import { runReminders } from "@/lib/timesheets/flow";

/** Run the 7am / 6pm reminder now. dryRun lists who would be notified without sending. */
export async function POST(request: Request) {
  return withAdmin(request, async () => {
    const b = (await request.json().catch(() => ({}))) as { kind?: string; dryRun?: boolean };
    const result = await runReminders(b.kind === "out" ? "out" : "in", new Date(), { force: true, dryRun: b.dryRun !== false });
    return Response.json({ ok: true, ...result });
  });
}
