import { cookieHeader, pinMatches, sessionCookie } from "@/lib/auth";
import { demoPin, serviceMode, visionMode } from "@/lib/mode";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { pin?: string };
  if (!pinMatches(body.pin || "")) {
    return Response.json({ error: "That PIN is not right." }, { status: 401 });
  }
  return Response.json(
    { ok: true, mode: serviceMode(), vision: visionMode() },
    { headers: { "Set-Cookie": cookieHeader(sessionCookie(), request) } },
  );
}

export async function GET() {
  return Response.json({
    mode: serviceMode(),
    vision: visionMode(),
    demoPin: demoPin(),
  });
}
