import { timingSafeEqual } from "crypto";
import { sessionFrom } from "@/lib/auth";
import { readEnv } from "@/lib/env";
import { ts } from "@/lib/timesheets/store";

/** Encrypted PIN resets for scripts/sync-staff-pins.mjs (box). Bearer TIMESHEET_EXPORT_TOKEN or admin. Ciphertext only. */
export async function GET(request: Request) {
  const want = readEnv("TIMESHEET_EXPORT_TOKEN") || "";
  const got = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const bearer = !!want && !!got && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!bearer && sessionFrom(request.headers.get("cookie"))?.role !== "admin") return Response.json({ error: "Unauthorised." }, { status: 401 });
  return Response.json({ resets: await ts("pinCiphers") }, { headers: { "Cache-Control": "private, no-store" } });
}
