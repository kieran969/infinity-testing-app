import { accounts, publicAccount } from "@/lib/accounts";
import { withAdmin } from "@/lib/http";
import { pushMode } from "@/lib/push/notify";
import { nearestCheck, sm8WeekEvents, type CrossCheck } from "@/lib/servicem8/crosscheck";
import { blockMode } from "@/lib/servicem8/leave-block";
import { smsStatus } from "@/lib/sms/ghl";
import { ts } from "@/lib/timesheets/store";
import { addDays } from "@/lib/timesheets/time";
import { loadWeek, mondayFor } from "@/lib/timesheets/week";

/** Office view data: the week grid, leave to decide, audit trail and recent notifications. */
export async function GET(request: Request) {
  return withAdmin(request, async () => {
    const monday = mondayFor(new URL(request.url).searchParams.get("week"));
    const { entries, ...week } = await loadWeek(monday);
    // Read-only ServiceM8 cross-check (clock on/off + recorded job check-ins; the API has no GPS history).
    const crossCheck: Record<string, { in: CrossCheck | null; out: CrossCheck | null }> = {};
    let crossCheckError = "";
    try {
      const byId = new Map(accounts().map((a) => [a.id, a.sm8Uuid || ""]));
      const events = entries.length ? await sm8WeekEvents(monday, [...byId.values()]) : [];
      for (const e of entries) {
        const mine = events.filter((ev) => ev.staffUuid && ev.staffUuid === byId.get(e.staffId));
        crossCheck[`${e.staffId}|${e.day}`] = { in: nearestCheck(e.startAt, e.startGps, "in", mine), out: nearestCheck(e.endAt, e.endGps, "out", mine) };
      }
    } catch (error) {
      crossCheckError = `ServiceM8 cross-check unavailable: ${(error as Error).message}`;
    }
    const pending = await ts("listLeave", { status: ["pending"] });
    const recentLeave = await ts("listLeave", { from: addDays(monday, -30) });
    const audit = await ts("auditFor", monday, week.sunday);
    const notifications = await ts("notifications", 40);
    const subs = await ts("subsFor", accounts().map((a) => a.id).concat("office"));
    return Response.json(
      {
        ...week,
        crossCheck,
        crossCheckError,
        pending,
        recentLeave,
        audit,
        notifications,
        staff: accounts().map((a) => ({ ...publicAccount(a), devices: subs.filter((s) => s.staffId === a.id).length })),
        flags: { leaveSm8Block: blockMode(), sms: smsStatus(), push: pushMode() },
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}
