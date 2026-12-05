import { withSession } from "@/lib/http";
import { pushMode, vapid } from "@/lib/push/notify";
import { ts } from "@/lib/timesheets/store";

/** VAPID public key for pushManager.subscribe, and per-person subscriptions. */
export async function GET(request: Request) {
  return withSession(request, async () => Response.json({ publicKey: vapid()?.publicKey || null, mode: pushMode() }));
}

export async function POST(request: Request) {
  return withSession(request, async (session) => {
    const body = (await request.json().catch(() => ({}))) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    await ts("saveSub", session.staffId, { endpoint: body.endpoint || "", p256dh: body.keys?.p256dh || "", auth: body.keys?.auth || "" }, request.headers.get("user-agent") || "");
    return Response.json({ ok: true });
  });
}

export async function DELETE(request: Request) {
  return withSession(request, async () => {
    const body = (await request.json().catch(() => ({}))) as { endpoint?: string };
    if (body.endpoint) await ts("deleteSub", body.endpoint);
    return Response.json({ ok: true });
  });
}
