import { withSession } from "@/lib/http";
import { staffGet, staffPost } from "@/lib/stock/api";

/** Techs: their own van (counts, used, restock confirm, stockouts, tool and van checks). GET ?op=me */
export async function GET(request: Request) {
  return withSession(request, async (s) => {
    const q = new URL(request.url).searchParams;
    return Response.json(await staffGet(s, q.get("op") || "me", q), { headers: { "Cache-Control": "no-store" } });
  });
}

export async function POST(request: Request) {
  return withSession(request, async (s) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.op !== "string") return Response.json({ error: "Body must be {op, …}." }, { status: 400 });
    return Response.json(await staffPost(s, body.op, body));
  });
}
