import { withSession } from "@/lib/http";
import { wc } from "@/lib/warranty/store";

/** Signed-in staff: the office's brand table override (empty = built-in table). The Warranty Claim form loads it. */
export async function GET(request: Request) {
  return withSession(request, async () => Response.json(await wc("brands"), { headers: { "Cache-Control": "private, no-store" } }));
}
