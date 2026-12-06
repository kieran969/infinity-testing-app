import { withSession } from "@/lib/http";
import { getJob } from "@/lib/servicem8/client";
import { findPylonDesign } from "@/lib/site/pylon";

/** The Pylon design's latest panel snapshot, proxied so the phone can cache it and draw on it (same origin). */
export async function GET(request: Request, ctx: { params: Promise<{ job: string }> | { job: string } }) {
  return withSession(request, async () => {
    const { job: jobUuid } = await ctx.params;
    const job = await getJob(jobUuid);
    const design = job ? await findPylonDesign(job.jobNumber, job.address) : null;
    if (!design?.snapshotUrl) return Response.json({ error: "No Pylon snapshot for this job." }, { status: 404 });
    const res = await fetch(design.snapshotUrl);
    if (!res.ok) return Response.json({ error: `Pylon image failed (${res.status}).` }, { status: 502 });
    return new Response(res.body, { headers: { "Content-Type": res.headers.get("content-type") || "image/png", "Cache-Control": "private, max-age=3600" } });
  });
}
