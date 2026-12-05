import { timingSafeEqual } from "crypto";
import { sessionFrom } from "@/lib/auth";
import { readEnv } from "@/lib/env";

/** WARRANTY_BOT_TOKEN bearer. Only the /api/warranty/* routes call this; no other route accepts the token. */
export function botTokenOk(request: Request): boolean {
  const want = readEnv("WARRANTY_BOT_TOKEN");
  const header = request.headers.get("authorization") || "";
  if (!/^Bearer\s+/i.test(header)) return false;
  const got = header.replace(/^Bearer\s+/i, "").trim();
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** "warranty-bot" for the bot token, "office:<name>" for an admin session, else throws 401/403. */
export function warrantyActor(request: Request): string {
  if (botTokenOk(request)) return "warranty-bot";
  const session = sessionFrom(request.headers.get("cookie"));
  if (session?.role === "admin") return `office:${session.name}`;
  throw Object.assign(new Error(session ? "Only the office or the Warranty bot can do that." : "Unauthorised."), { status: session ? 403 : 401 });
}
