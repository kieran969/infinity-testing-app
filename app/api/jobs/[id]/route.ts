import { withSession } from "@/lib/http";
import { serviceMode, visionMode } from "@/lib/mode";
import { getJob, getJobContact, listAttachments, listNotes } from "@/lib/servicem8/client";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const job = await getJob(id);
    if (!job) return Response.json({ error: "Job not found." }, { status: 404 });
    const [notes, attachments, contact] = await Promise.all([listNotes(id), listAttachments(id), getJobContact(id).catch(() => null)]);
    return Response.json({
      job: { ...job, contact: contact || undefined },
      notes,
      attachments,
      mode: serviceMode(),
      vision: visionMode(),
    });
  });
}
