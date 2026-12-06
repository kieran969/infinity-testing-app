import { withAdmin } from "@/lib/http";
import { adminGet, adminPost } from "@/lib/stock/api";

/** Office only: locations, catalogue, pars, restock, orders, usage, tools, checks, reports, settings. */
export async function GET(request: Request) {
  return withAdmin(request, async (s) => {
    const q = new URL(request.url).searchParams;
    return Response.json(await adminGet(s, q.get("op") || "overview", q), { headers: { "Cache-Control": "no-store" } });
  });
}

export async function POST(request: Request) {
  return withAdmin(request, async (s) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.op !== "string") return Response.json({ error: "Body must be {op, …}." }, { status: 400 });
    return Response.json(await adminPost(s, body.op, body));
  });
}
