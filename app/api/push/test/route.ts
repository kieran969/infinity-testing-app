import { withSession } from "@/lib/http";
import { notifyStaff } from "@/lib/push/notify";

/** Sends a test notification to the signed-in person's own devices. */
export async function POST(request: Request) {
  return withSession(request, async (session) => {
    const sent = await notifyStaff([session.staffId], { title: "Infinity App", body: "Notifications are working.", url: "/time", tag: "test" }, "test");
    return Response.json({ ok: true, sent });
  });
}
