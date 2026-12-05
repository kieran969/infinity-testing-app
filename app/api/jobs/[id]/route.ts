import { withSession } from "@/lib/http";
import { serviceMode, visionMode } from "@/lib/mode";
import { getJob, listAttachments, listNotes } from "@/lib/servicem8/client";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const job = await getJob(id);
    if (!job) return Response.json({ error: "Job not found." }, { status: 404 });
    const [notes, attachments] = await Promise.all([listNotes(id), listAttachments(id)]);
    return Response.json({
      job,
      notes,
      attachments,
      mode: serviceMode(),
      vision: visionMode(),
    });
  });
}
