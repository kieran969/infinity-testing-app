import { getTemplate } from "@/lib/sheets/load";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import { withSession } from "@/lib/http";
import { visionMode } from "@/lib/mode";
import { renderCertificate } from "@/lib/pdf/certificate";
import { buildSummaryNote, pdfFilename } from "@/lib/summary-note";
import { getJob, saveSheetToJob } from "@/lib/servicem8/client";
import type { FieldValue, SignageSectionState } from "@/lib/sheets/types";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const body = (await request.json()) as {
      templateId?: string;
      values?: Record<string, FieldValue>;
      signage?: Record<string, SignageSectionState>;
      aiReview?: string;
      includeAiReview?: boolean;
    };
    const template = getTemplate(body.templateId || "");
    if (!template) return Response.json({ error: "Unknown template." }, { status: 400 });
    const values = body.values || {};
    const signage = body.signage || {};
    const issues = blockingIssues(issuesForDraft({ templateId: template.id, values, signage }, visionMode()));
    if (issues.length) {
      return Response.json({ error: "The sheet still has items to finish.", issues }, { status: 422 });
    }
    const job = await getJob(id);
    if (!job) return Response.json({ error: "Job not found." }, { status: 404 });
    const filename = pdfFilename(job.jobNumber, template.id);
    const pdf = await renderCertificate({
      templateName: template.name,
      templateId: template.id,
      jobNumber: job.jobNumber,
      address: job.address,
      clientName: job.companyName,
      values,
      signage,
      aiReview: body.includeAiReview ? body.aiReview : undefined,
      includeAiReview: !!body.includeAiReview,
    });
    const note = buildSummaryNote({
      templateId: template.id,
      jobNumber: job.jobNumber,
      address: job.address,
      values,
      filename,
      aiReview: body.includeAiReview ? body.aiReview : undefined,
      includeAiReview: !!body.includeAiReview,
    });
    const saved = await saveSheetToJob(id, filename, pdf, note);
    return Response.json({
      ok: true,
      filename: saved.attachment.filename,
      attachmentUuid: saved.attachment.uuid,
      noteUuid: saved.noteUuid,
      mode: saved.mode,
      pdfBase64: Buffer.from(pdf).toString("base64"),
    });
  });
}
