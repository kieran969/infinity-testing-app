import { createHmac, timingSafeEqual } from "crypto";
import { readEnv } from "./env";
import { serviceMode } from "./mode";

const COOKIE = "ies_session";
const MAX_AGE_S = 60 * 60 * 14;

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

export function sessionCookie(now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ exp: now + MAX_AGE_S * 1000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function sessionValid(cookieHeader: string | null, now = Date.now()): boolean {
  if (!cookieHeader) return false;
  const raw = cookieHeader
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${COOKIE}=`));
  if (!raw) return false;
  const token = raw.slice(COOKIE.length + 1);
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
    return typeof body.exp === "number" && body.exp > now;
  } catch {
    return false;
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

export function assertSession(request: Request): void {
  if (!sessionValid(request.headers.get("cookie"))) {
    const error = new Error("Sign in required.");
    (error as Error & { status: number }).status = 401;
    throw error;
  }
}
