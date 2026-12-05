import { guarded } from "@/lib/http";
import { downloadAttachment } from "@/lib/servicem8/client";
import { warrantyActor } from "@/lib/warranty/auth";
import { wc } from "@/lib/warranty/store";
import { renderWarrantyClaim } from "@/lib/pdf/warranty";
import { PHOTO_SLOTS } from "@/lib/warranty/claim";

/**
 * GET /api/warranty/claims/:id/files/{pdf|json|photo-<id>|att-<uuid>}
 * Only files listed on that claim. Photos are kept in the claim store; the PDF/JSON come from the ServiceM8 job.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string; file: string }> }) {
  return guarded(async () => {
    warrantyActor(request);
    const { id, file } = await ctx.params;
    const record = await wc("get", id);
    if (!record) return Response.json({ error: "Claim not found." }, { status: 404 });
    const headers = { "Cache-Control": "private, no-store" };
    if (file.startsWith("photo-")) {
      const photo = await wc("photo", id, file.slice(6));
      if (!photo) return Response.json({ error: "File not found." }, { status: 404 });
      return new Response(Buffer.from(photo.b64, "base64"), { headers: { ...headers, "Content-Type": photo.mime } });
    }
    const files = record.claim.files || ({} as Record<string, string>);
    let uuid = "";
    let type = "application/octet-stream";
    let name = file;
    if (file === "pdf" && !files.pdfAttachmentUuid) {
      // Test claims (never on ServiceM8): the PDF is rebuilt from the stored claim and photos.
      const photos = [];
      for (const p of (record.claim.photos || []).filter((x) => x.photoId).slice(0, 12)) {
        const got = await wc("photo", id, p.photoId!);
        if (got) photos.push({ label: PHOTO_SLOTS.find(([s]) => s === p.slot)?.[1] || p.slot, caption: p.caption, dataUrl: `data:${got.mime};base64,${got.b64}` });
      }
      const pdf = await renderWarrantyClaim(record.claim, photos, undefined, new Date(record.createdAt));
      return new Response(pdf as BodyInit, { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${files.pdf}"` } });
    }
    if (file === "pdf") [uuid, type, name] = [files.pdfAttachmentUuid || "", "application/pdf", files.pdf];
    else if (file === "json") {
      // The JSON is rebuilt from the store (it also carries the history); no ServiceM8 read needed.
      return Response.json({ ...record.claim, status: record.status, history: record.history }, { headers });
    } else if (file.startsWith("att-")) {
      uuid = file.slice(4);
      if (!(record.claim.photos || []).some((p) => p.attachmentUuid === uuid)) return Response.json({ error: "File not found." }, { status: 404 });
      type = "image/jpeg";
    }
    if (!uuid) return Response.json({ error: "File not found." }, { status: 404 });
    const got = await downloadAttachment(uuid);
    return new Response(got.bytes as BodyInit, { headers: { ...headers, "Content-Type": got.contentType || type, "Content-Disposition": `inline; filename="${name}"` } });
  });
}
