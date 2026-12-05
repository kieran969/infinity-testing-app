import { withSession } from "@/lib/http";
import { serviceMode, visionMode } from "@/lib/mode";
import { listJobs } from "@/lib/servicem8/client";

export async function GET(request: Request) {
  return withSession(request, async () => {
    const query = new URL(request.url).searchParams.get("q") || "";
    const jobs = await listJobs(query);
    return Response.json({ jobs, mode: serviceMode(), vision: visionMode() });
  });
}
