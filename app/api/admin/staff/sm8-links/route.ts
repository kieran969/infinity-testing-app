import { withAdmin } from "@/lib/http";
import { staffLinks } from "@/lib/site/staff-links";

/** Office only, read-only: is every account linked to the right ServiceM8 staff member? (Drives "My jobs".) */
export async function GET(request: Request) {
  return withAdmin(request, async () => {
    try {
      return Response.json(await staffLinks(), { headers: { "Cache-Control": "private, no-store" } });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 502 });
    }
  });
}
