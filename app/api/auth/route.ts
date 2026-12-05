import { accountForPin, demoAccounts, OFFICE, refreshPinOverrides } from "@/lib/accounts";
import { cookieHeader, pinMatches, sessionCookie } from "@/lib/auth";
import { demoPin, serviceMode, visionMode } from "@/lib/mode";
import { ts } from "@/lib/timesheets/store";

/**
 * Sign in with a personal 6-digit PIN (STAFF_ACCOUNTS secret) or the shared APP_PIN (office/admin, kept during the
 * move to personal PINs). Wrong PINs are throttled per address in the timesheet Durable Object.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { pin?: string };
  const pin = String(body.pin || "").trim();
  const ip = request.headers.get("cf-connecting-ip") || "local";
  let throttle = true;
  try {
    throttle = await ts("loginAllowed", ip);
  } catch {
    throttle = true; // store unavailable: do not lock everyone out
  }
  if (!throttle) return Response.json({ error: "Too many wrong PINs. Wait 15 minutes and try again." }, { status: 429 });
  await refreshPinOverrides(true);
  const account = pinMatches(pin) ? OFFICE : accountForPin(pin);
  if (!account) {
    await ts("loginFailed", ip).catch(() => undefined);
    return Response.json({ error: "That PIN is not right." }, { status: 401 });
  }
  await ts("loginOk", ip).catch(() => undefined);
  if (account.id !== OFFICE.id) await ts("markLogin", account.id).catch(() => undefined);
  return Response.json(
    { ok: true, mode: serviceMode(), vision: visionMode(), name: account.name, role: account.role, timesheet: account.timesheet },
    { headers: { "Set-Cookie": cookieHeader(sessionCookie(account), request) } },
  );
}

export async function GET() {
  return Response.json({
    mode: serviceMode(),
    vision: visionMode(),
    demoPin: demoPin(),
    demoAccounts: demoAccounts(),
  });
}
