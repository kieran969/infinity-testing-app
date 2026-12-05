import { company } from "@/config/company";
import { withSession } from "@/lib/http";
import { visionMode } from "@/lib/mode";
import { mapToFields } from "@/lib/parse/map-sheet";
import { descriptionSiteItems, parseJobText } from "@/lib/parse/notes";
import { getJob, listNotes, downloadAttachment } from "@/lib/servicem8/client";
import { readJobNotes, readNameplates, type VisionImage } from "@/lib/vision";

type PhotoIn = { name?: string; dataUrl?: string; attachmentId?: string };

async function toImage(photo: PhotoIn, plateSlot: string): Promise<VisionImage | null> {
  if (photo.dataUrl) {
    const match = photo.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) return null;
    return {
      mediaType: match[1],
      base64: match[2].replace(/\s/g, ""),
      attachmentId: photo.attachmentId,
      plateSlot,
      name: photo.name,
    };
  }
  if (!photo.attachmentId) return null;
  try {
    const file = await downloadAttachment(photo.attachmentId);
    return {
      mediaType: file.contentType || "image/png",
      base64: Buffer.from(file.bytes).toString("base64"),
      attachmentId: photo.attachmentId,
      plateSlot,
      name: photo.name || file.name,
    };
  } catch {
    return { mediaType: "image/png", base64: "", attachmentId: photo.attachmentId, plateSlot, name: photo.name };
  }
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const body = (await request.json()) as {
      templateId?: string;
      plates?: Record<string, { photos?: PhotoIn[] }>;
    };
    const job = await getJob(id);
    if (!job) return Response.json({ error: "Job not found." }, { status: 404 });
    const notes = await listNotes(id);
    const text = [job.description, ...notes.map((n) => n.note)].filter(Boolean).join("\n");
    const [parsedAll, modelNotes] = await Promise.all([Promise.resolve(parseJobText(text)), readJobNotes(text)]);
    // NMI and meter number always live in the job description; read them from there first and say so.
    const fromDescription = descriptionSiteItems(job.description);
    const own = new Set(fromDescription.map((item) => item.key));
    const parsed = [...fromDescription, ...parsedAll.filter((item) => !own.has(item.key))];
    const images: VisionImage[] = [];
    for (const [slot, plate] of Object.entries(body.plates || {})) {
      for (const photo of plate.photos || []) {
        const image = await toImage(photo, slot);
        if (!image) continue;
        images.push(image);
      }
    }
    // Photos already in the ServiceM8 diary are read by /scan/photos (sorted, classified, resized on the phone).
    const vision = await readNameplates(images.filter((img) => img.base64 || img.attachmentId));
    const fields = mapToFields({
      job: { clientName: job.companyName, address: job.address, jobNumber: job.jobNumber },
      notes: [...parsed, ...modelNotes.filter((item) => !own.has(item.key))],
      vision,
      contractorLicence: company.contractorLicence,
    });
    return Response.json({ fields, vision: visionMode() });
  });
}
