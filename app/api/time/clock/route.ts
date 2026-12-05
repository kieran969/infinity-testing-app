import { withSession } from "@/lib/http";
import type { ClockInput } from "@/lib/timesheets/core";
import { ts } from "@/lib/timesheets/store";
import { ValidationError } from "@/lib/timesheets/types";

/** Check in / out / breaks for the signed-in person. `time` + `day` = typed late; `at` = device time (offline queue). */
export async function POST(request: Request) {
  return withSession(request, async (session) => {
    const body = (await request.json().catch(() => ({}))) as ClockInput;
    if (!["in", "out", "break-start", "break-end"].includes(body.action)) throw new ValidationError({ action: "Unknown action." });
    const entry = await ts("clockAction", session.staffId, {
      action: body.action,
      at: body.at,
      day: body.day,
      time: body.time,
      late: body.late,
      gps: body.gps || null,
      gpsNote: body.gpsNote || null,
      clientId: body.clientId,
      breakMinutes: body.breakMinutes ?? null,
    });
    return Response.json({ ok: true, entry });
  });
}
