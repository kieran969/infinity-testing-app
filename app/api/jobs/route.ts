import { withSession } from "@/lib/http";
import { serviceMode, visionMode } from "@/lib/mode";
import { searchAllJobs } from "@/lib/servicem8/client";

export async function GET(request: Request) {
  return withSession(request, async () => {
    const query = (new URL(request.url).searchParams.get("q") || "").slice(0, 100);
    try {
      const { jobs, total, warning } = await searchAllJobs(query);
      return Response.json({ jobs, total, warning, query, mode: serviceMode(), vision: visionMode() });
    } catch (error) {
      const status = (error as { status?: number }).status || 502;
      const message = error instanceof Error ? error.message : "Could not reach ServiceM8.";
      return Response.json({ error: message, query }, { status });
    }
  });
}
