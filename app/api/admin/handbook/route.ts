import { withAdmin } from "@/lib/http";
import { hb } from "@/lib/handbook/store";
import type { HandbookPage } from "@/lib/handbook/search";

/** Office only: upload handbook pages {pages:[{slug,title,md,adminOnly,order}], replace?: true}. Used by scripts/upload-handbook.mjs. */
export async function POST(request: Request) {
  return withAdmin(request, async (session) => {
    const body = (await request.json().catch(() => null)) as { pages?: HandbookPage[]; replace?: boolean } | null;
    if (!body || !Array.isArray(body.pages)) return Response.json({ error: "Body must be {pages:[…]}." }, { status: 400 });
    return Response.json({ ok: true, ...(await hb("put", body.pages, `office:${session.name}`, body.replace !== false)) });
  });
}
