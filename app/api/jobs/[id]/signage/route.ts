import { withSession } from "@/lib/http";
import { signageFor } from "@/lib/sheets/load";
import { downloadAttachment } from "@/lib/servicem8/client";
import { checkSignage, type VisionImage } from "@/lib/vision";

type PhotoIn = { name?: string; dataUrl?: string; attachmentId?: string };

async function toImage(photo: PhotoIn): Promise<VisionImage | null> {
  if (photo.dataUrl) {
    const match = photo.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) return null;
    return { mediaType: match[1], base64: match[2].replace(/\s/g, ""), attachmentId: photo.attachmentId, name: photo.name };
  }
  if (!photo.attachmentId) return null;
  try {
    const file = await downloadAttachment(photo.attachmentId);
    return {
      mediaType: file.contentType || "image/png",
      base64: Buffer.from(file.bytes).toString("base64"),
      attachmentId: photo.attachmentId,
      name: file.name,
    };
  } catch {
    return { mediaType: "image/png", base64: "", attachmentId: photo.attachmentId, name: photo.name };
  }
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    await ctx.params;
    const body = (await request.json()) as {
      templateId?: string;
      sectionId?: string;
      photos?: PhotoIn[];
    };
    const section = signageFor(body.templateId || "").find((s) => s.id === body.sectionId);
    if (!section) return Response.json({ error: "Signage section not found." }, { status: 400 });
    const images = (await Promise.all((body.photos || []).map(toImage))).filter((img): img is VisionImage => !!img);
    const result = await checkSignage(section, images);
    return Response.json(result);
  });
}
