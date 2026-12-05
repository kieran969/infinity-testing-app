import { accountById } from "@/lib/accounts";
import { withSession } from "@/lib/http";
import type { LeaveInput } from "@/lib/timesheets/core";
import { submitLeave } from "@/lib/timesheets/flow";
import { ts } from "@/lib/timesheets/store";
import { ValidationError } from "@/lib/timesheets/types";

export async function GET(request: Request) {
  return withSession(request, async (session) => Response.json({ leave: await ts("listLeave", { staffId: session.staffId }) }, { headers: { "Cache-Control": "private, no-store" } }));
}

export async function POST(request: Request) {
  return withSession(request, async (session) => {
    const account = accountById(session.staffId);
    if (!account || account.id === "office") throw new ValidationError({ type: "Sign in with your own PIN to request leave." });
    const body = (await request.json().catch(() => ({}))) as LeaveInput;
    const { leave, notified } = await submitLeave(account, body);
    return Response.json({ ok: true, leave, notified: notified.map((n) => n.result) });
  });
}
