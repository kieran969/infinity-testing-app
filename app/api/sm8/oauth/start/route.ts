import { sessionFrom } from "@/lib/auth";
import { startConnect } from "@/lib/tech/oauth";

/**
 * Office only. Sends the signed-in office user to ServiceM8's consent screen (publish_sms) with a single-use CSRF state.
 * Also the "Addon Activation URL" registered in ServiceM8: if someone lands here without an office session they're sent to Tech tools.
 */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const session = sessionFrom(request.headers.get("cookie"));
  if (!session || session.role !== "admin") return Response.redirect(`${origin}/admin/tech?oauth=signin`, 302);
  try {
    return Response.redirect(await startConnect(session.staffId, origin), 302);
  } catch (error) {
    return Response.redirect(`${origin}/admin/tech?oauth=error&why=${encodeURIComponent((error as Error).message.slice(0, 160))}`, 302);
  }
}
