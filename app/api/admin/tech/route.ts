import { withAdmin } from "@/lib/http";
import { techAdminGet, techAdminPost } from "@/lib/tech/api";

/** Office: tech tool switches + job allowlist, open check-ins, sync log. */
export async function GET(request: Request) {
  return withAdmin(request, async () => {
    const q = new URL(request.url).searchParams;
    return Response.json(await techAdminGet(q.get("op") || "overview", q, new URL(request.url).origin), { headers: { "Cache-Control": "no-store" } });
  });
}

export async function POST(request: Request) {
  return withAdmin(request, async () => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.op !== "string") return Response.json({ error: "Body must be {op, …}." }, { status: 400 });
    return Response.json(await techAdminPost(body.op, body));
  });
}
