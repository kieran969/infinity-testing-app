import { withAdmin } from "@/lib/http";
import { brandJsonIssues } from "@/config/warranty/brands";
import { ValidationError } from "@/lib/timesheets/types";
import { wc } from "@/lib/warranty/store";

/**
 * Office only: upload the brand table override (JSON array of brand rows, `match` as a regex string).
 * Stored in the Durable Object, not in git. scripts/upload-warranty-brands.mjs pushes a file.
 */
export async function POST(request: Request) {
  return withAdmin(request, async (session) => {
    const body = (await request.json().catch(() => null)) as { brands?: unknown } | null;
    const rows = body?.brands;
    const issues = brandJsonIssues(rows);
    if (Object.keys(issues).length) throw new ValidationError(issues);
    return Response.json({ ok: true, ...(await wc("setBrands", rows as unknown[], `office:${session.name}`)) });
  });
}
