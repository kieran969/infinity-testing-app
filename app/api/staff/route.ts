import { withSession } from "@/lib/http";
import { getRoster } from "@/lib/staff-server";

/** Infinity's electricians for the technician pickers. PIN session only; never cached by shared caches. */
export async function GET(request: Request) {
  return withSession(request, async () => {
    const roster = getRoster();
    return Response.json(roster, { headers: { "Cache-Control": "private, no-store" } });
  });
}
