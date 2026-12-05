import { accountById } from "@/lib/accounts";
import { sessionFrom } from "@/lib/auth";
import { serviceMode, visionMode } from "@/lib/mode";

export async function GET(request: Request) {
  const session = sessionFrom(request.headers.get("cookie"));
  if (!session) return Response.json({ ok: false }, { status: 401 });
  const account = accountById(session.staffId);
  return Response.json(
    { ok: true, mode: serviceMode(), vision: visionMode(), staffId: session.staffId, name: session.name, role: session.role, timesheet: !!account?.timesheet },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
