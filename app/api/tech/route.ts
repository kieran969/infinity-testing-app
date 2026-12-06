import { withSession } from "@/lib/http";
import { techGet, techPost } from "@/lib/tech/api";

/** Tech tools that replace the ServiceM8 tech app: check in/out, notes, materials, complete. GET ?op=state|mine|catalogue|staff */
export async function GET(request: Request) {
  return withSession(request, async (s) => {
    const q = new URL(request.url).searchParams;
    return Response.json(await techGet(s, q.get("op") || "", q), { headers: { "Cache-Control": "no-store" } });
  });
}

export async function POST(request: Request) {
  return withSession(request, async (s) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.op !== "string") return Response.json({ error: "Body must be {op, …}." }, { status: 400 });
    return Response.json(await techPost(s, body.op, body));
  });
}
