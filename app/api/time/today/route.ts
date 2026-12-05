import { accountById } from "@/lib/accounts";
import { withSession } from "@/lib/http";
import { breakMinutes, workedHours } from "@/lib/timesheets/calc";
import { dayHours } from "@/lib/timesheets/flow";
import { ts } from "@/lib/timesheets/store";
import { addDays, perthDay, publicHoliday } from "@/lib/timesheets/time";

export async function GET(request: Request) {
  return withSession(request, async (session) => {
    const day = new URL(request.url).searchParams.get("day") || perthDay();
    const entry = await ts("entry", session.staffId, day);
    const leave = await ts("listLeave", { staffId: session.staffId, from: addDays(perthDay(), -60) });
    return Response.json(
      {
        day,
        today: perthDay(),
        holiday: publicHoliday(day) || null,
        name: session.name,
        timesheet: !!accountById(session.staffId)?.timesheet,
        entry,
        hours: workedHours(entry),
        breakMinutes: entry ? breakMinutes(entry) : 0,
        leave,
        dayHours: dayHours(),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}
