import { createHmac, timingSafeEqual } from "crypto";
import { readEnv } from "./env";
import { serviceMode } from "./mode";
import { OFFICE, accountById, pinVersion, type Account, type Role } from "./accounts";

const COOKIE = "ies_session";
/** Logins are remembered on the phone for 180 days so staff do not type the PIN every day. */
const MAX_AGE_S = 60 * 60 * 24 * 180;

export type Session = { staffId: string; name: string; role: Role };

function secret(): string {
  const set = readEnv("APP_SESSION_SECRET");
  if (set) return set;
  if (serviceMode() === "mock") return "dev-only-mock-session-secret";
  throw new Error("APP_SESSION_SECRET is required when ServiceM8 is in live mode.");
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function expectedPin(): string {
  const pin = readEnv("APP_PIN");
  if (pin) return pin;
  if (serviceMode() === "mock") return "2468";
  return "";
}

export function pinMatches(input: string): boolean {
  const expected = expectedPin();
  if (!expected || !input) return false;
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function sessionCookie(account: Account = OFFICE, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ exp: now + MAX_AGE_S * 1000, sid: account.id, pv: pinVersion(account) })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function sessionValid(cookieHeader: string | null, now = Date.now()): boolean {
  return !!sessionFrom(cookieHeader, now);
}

/** Who is signed in. A session from before individual PINs (no sid) counts as the office login. */
export function sessionFrom(cookieHeader: string | null, now = Date.now()): Session | null {
  if (!cookieHeader) return null;
  const raw = cookieHeader
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  const token = raw.slice(COOKIE.length + 1);
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number; sid?: string; pv?: string };
    if (typeof body.exp !== "number" || body.exp <= now) return null;
    const account = accountById(body.sid || OFFICE.id);
    if (!account) return null;
    if (body.sid && body.pv !== pinVersion(account)) return null; // PIN regenerated: sign in again
    return { staffId: account.id, name: account.name, role: account.role };
  } catch {
    return null;
  }
}

export function cookieName(): string {
  return COOKIE;
}

export function cookieHeader(token: string, request?: Request): string {
  const proto = request ? new URL(request.url).protocol : "";
  const secure = proto === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure}`;
}

export function clearCookieHeader(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function assertSession(request: Request): Session {
  const session = sessionFrom(request.headers.get("cookie"));
  if (!session) {
    const error = new Error("Sign in required.");
    (error as Error & { status: number }).status = 401;
    throw error;
  }
  return session;
}

export function assertAdmin(request: Request): Session {
  const session = assertSession(request);
  if (session.role !== "admin") throw Object.assign(new Error("Only the office can do that."), { status: 403 });
  return session;
}
