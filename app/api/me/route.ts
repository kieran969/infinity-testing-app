import { sessionValid } from "@/lib/auth";
import { serviceMode, visionMode } from "@/lib/mode";

export async function GET(request: Request) {
  if (!sessionValid(request.headers.get("cookie"))) {
    return Response.json({ ok: false }, { status: 401 });
  }
  return Response.json({ ok: true, mode: serviceMode(), vision: visionMode() });
}
