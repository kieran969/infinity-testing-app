import { withSession } from "@/lib/http";
import { hb } from "@/lib/handbook/store";

/** Signed-in staff: handbook sections (office also sees admin-only pages). Content lives in the Durable Object, not in git. */
export async function GET(request: Request) {
  return withSession(request, async (s) => Response.json({ pages: await hb("list", s.role === "admin") }, { headers: { "Cache-Control": "private, no-store" } }));
}
