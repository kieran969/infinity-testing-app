import { accountById } from "@/lib/accounts";
import { sessionFrom } from "@/lib/auth";
import { serviceMode, visionMode } from "@/lib/mode";
import { st } from "@/lib/stock/store";
import { ts } from "@/lib/timesheets/store";

export async function GET(request: Request) {
  const session = sessionFrom(request.headers.get("cookie"));
  if (!session) return Response.json({ ok: false }, { status: 401 });
  const account = accountById(session.staffId);
  if (session.staffId !== "office") await ts("markSeen", session.staffId).catch(() => undefined);
  // Only staff with a vehicle assigned server-side (Office → Stock → Vans) get one; nobody is asked to pick.
  const van = await st("vanFor", session.staffId).catch(() => null);
  const vehicle = van ? { id: van.id, name: van.name } : null;
  return Response.json(
    { ok: true, mode: serviceMode(), vision: visionMode(), staffId: session.staffId, name: session.name, role: session.role, timesheet: !!account?.timesheet, vehicle },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
