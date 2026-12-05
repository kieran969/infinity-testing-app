import { withSession } from "@/lib/http";
import { hb } from "@/lib/handbook/store";

export async function GET(request: Request) {
  return withSession(request, async (s) => {
    const q = new URL(request.url).searchParams.get("q") || "";
    const hits = q.trim() ? await hb("search", q, s.role === "admin", 8) : [];
    return Response.json({ q, hits: hits.map(({ text: _t, ...h }) => h) }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
