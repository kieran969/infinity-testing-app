import { getForm, getTemplate } from "@/lib/sheets/load";
import { formNote } from "@/lib/forms/runtime";
import { renderTake5 } from "@/lib/pdf/take5";
import { renderReport, type ReportPhoto } from "@/lib/pdf/report";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import { withSession } from "@/lib/http";
import { serviceMode, visionMode } from "@/lib/mode";
import { renderCertificate } from "@/lib/pdf/certificate";
import { buildSummaryNote, pdfFilename } from "@/lib/summary-note";
import { createJobNote, downloadAttachment, getJob, saveSheetToJob, uploadAttachment } from "@/lib/servicem8/client";
import { buildEnoticePack, nocNote } from "@/lib/forms/enotice";
import { renderEscDraft, renderLodgementPack } from "@/lib/pdf/noc";
import type { FieldValue, SignageSectionState } from "@/lib/sheets/types";
import { loadBrandTable, submitWarrantyClaim } from "@/lib/warranty/flow";

/** Data plate photos for the report. Photos already on the job are fetched (at most 4, to stay inside the request budget). */
async function platePhotosFor(photos: ReportPhoto[]): Promise<ReportPhoto[]> {
  const out: ReportPhoto[] = [];
  let fetched = 0;
  for (const photo of photos.slice(0, 8)) {
    if (photo?.dataUrl?.startsWith("data:image/")) out.push(photo);
    else if (photo?.attachmentId && fetched < 4) {
      fetched += 1;
      try {
        const file = await downloadAttachment(photo.attachmentId);
        const type = /jpe?g/i.test(file.contentType || file.name || "") ? "image/jpeg" : "image/png";
        out.push({ label: photo.label, caption: photo.caption, dataUrl: `data:${type};base64,${Buffer.from(file.bytes).toString("base64")}` });
      } catch {
        /* skipped: shows as not supplied */
      }
    }
  }
  return out;
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async (session) => {
    const { id } = await ctx.params;
    const body = (await request.json()) as {
      templateId?: string;
      values?: Record<string, FieldValue>;
      signage?: Record<string, SignageSectionState>;
      aiReview?: string;
      includeAiReview?: boolean;
      platePhotos?: ReportPhoto[];
    };
    const template = getTemplate(body.templateId || "");
    if (!template) return Response.json({ error: "Unknown template." }, { status: 400 });
    const values = body.values || {};
    const signage = body.signage || {};
    if (template.id === "warranty-claim") await loadBrandTable();
    const issues = blockingIssues(issuesForDraft({ templateId: template.id, values, signage }, visionMode()));
    if (issues.length) {
      return Response.json({ error: "The sheet still has items to finish.", issues }, { status: 422 });
    }
    const job = await getJob(id);
    if (!job) return Response.json({ error: "Job not found." }, { status: 404 });
    const form = getForm(template.id);
    if (form && form.pdf === "warranty") {
      // Warranty Claim: PDF + JSON, diary note, Warranty badge/category, claim record for the Warranty bot, office push.
      const result = await submitWarrantyClaim(job, values, body.platePhotos || [], session.staffId);
      return Response.json({
        ok: true,
        duplicate: result.duplicate,
        claimId: result.record.id,
        claimStatus: result.record.status,
        eligibility: result.record.claim.eligibilityDetail?.summary,
        filename: result.filename,
        attachmentUuid: result.attachmentUuid,
        noteUuid: result.noteUuid,
        mode: result.mode,
        formName: form.groupName,
        ...(result.pdfBase64 ? { pdfBase64: result.pdfBase64 } : {}),
      });
    }
    if (form && form.pdf === "noc") {
      // NOC & ESC: ESC draft + eNotice lodgement pack (PDF + JSON), one diary note. Nothing is lodged with eNotice.
      const when = new Date();
      const input = { jobNumber: job.jobNumber, address: job.address, clientName: job.companyName, values, when };
      const pack = buildEnoticePack(input);
      const packPdf = await renderLodgementPack(input, pack);
      const escPdf = await renderEscDraft(input);
      const packFile = form.filename({ jobNumber: job.jobNumber, values, when });
      const escFile = packFile.replace(/^eNotice-lodgement-pack-/, "ESC-DRAFT-for-lodgement-");
      const jsonFile = packFile.replace(/\.pdf$/, ".json");
      const esc = await uploadAttachment(id, escFile, escPdf, "application/pdf");
      const packAtt = await uploadAttachment(id, packFile, packPdf, "application/pdf");
      const json = await uploadAttachment(id, jsonFile, new TextEncoder().encode(JSON.stringify(pack, null, 2)), "application/json");
      const noteUuid = await createJobNote(id, nocNote({ jobNumber: job.jobNumber, address: job.address, values, files: [escFile, packFile, jsonFile] }));
      return Response.json({
        ok: true,
        filename: packAtt.filename,
        attachmentUuid: packAtt.uuid,
        noteUuid,
        mode: serviceMode(),
        formName: form.groupName,
        files: [esc, packAtt, json].map((f) => f.filename),
        pdfBase64: Buffer.from(packPdf).toString("base64"),
        escPdfBase64: Buffer.from(escPdf).toString("base64"),
        packJson: pack,
      });
    }
    if (form && form.pdf !== "certificate") {
      const when = new Date();
      const formFile = form.filename({ jobNumber: job.jobNumber, values, when });
      const common = { templateId: template.id, jobNumber: job.jobNumber, address: job.address, clientName: job.companyName, values, when };
      const bytes =
        form.pdf === "report"
          ? await renderReport({ ...common, signage, platePhotos: await platePhotosFor(body.platePhotos || []) })
          : await renderTake5(common);
      const formSaved = await saveSheetToJob(
        id,
        formFile,
        bytes,
        formNote({ templateId: template.id, jobNumber: job.jobNumber, address: job.address, values, filename: formFile }),
      );
      return Response.json({
        ok: true,
        filename: formSaved.attachment.filename,
        attachmentUuid: formSaved.attachment.uuid,
        noteUuid: formSaved.noteUuid,
        mode: formSaved.mode,
        formName: form.groupName,
        pdfBase64: Buffer.from(bytes).toString("base64"),
      });
    }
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
