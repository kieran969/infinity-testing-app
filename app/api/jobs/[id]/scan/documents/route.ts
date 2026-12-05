import { withSession } from "@/lib/http";
import { visionMode } from "@/lib/mode";
import { downloadAttachment, listAttachments } from "@/lib/servicem8/client";
import { cacheGet, cacheSet } from "@/lib/vision/scan-cache";
import { pickEquipmentDocs, scanDocuments, type DocIn } from "@/lib/vision/scan";

const MAX_PDF_BYTES = 3 * 1024 * 1024;

/** Reads the job's invoice / design / order PDFs for the installed equipment. Read-only. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    if (visionMode() !== "openai") return Response.json({ equipment: [], fields: [], documents: [], message: "Document reading needs the OpenAI key." });
    const attachments = await listAttachments(id);
    const picked = pickEquipmentDocs(attachments.filter((a) => a.kind === "pdf"));
    const key = `docs:${id}:${picked.map((p) => p.uuid).join(",")}`;
    const cached = cacheGet(key);
    if (cached) return Response.json({ ...(cached as object), cached: true });
    const docs: DocIn[] = [];
    for (const att of picked) {
      try {
        const file = await downloadAttachment(att.uuid);
        if (file.bytes.byteLength > MAX_PDF_BYTES) continue;
        docs.push({ attachmentId: att.uuid, name: att.name, base64: Buffer.from(file.bytes).toString("base64") });
      } catch {
        // skip unreadable files
      }
    }
    const result = await scanDocuments(docs);
    cacheSet(key, result);
    return Response.json(result);
  });
}
