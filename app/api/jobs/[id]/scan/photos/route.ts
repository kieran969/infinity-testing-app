import { withSession } from "@/lib/http";
import { visionMode } from "@/lib/mode";
import { cacheGet, cacheSet } from "@/lib/vision/scan-cache";
import { classifyPhotos, extractPlate, locatePlates, type PhotoIn, type PlateKind } from "@/lib/vision/scan";

/**
 * Photos arrive already decoded and resized to JPEG by the phone (it can read AVIF/HEIC; the Worker and the AI cannot).
 * stage "classify": up to 20 small photos, one low-detail call. Returns which are data plates.
 * stage "locate": the plate photos, one high-detail call. Returns tight label boxes so the phone can crop the full-size photo.
 * stage "extract": cropped plates per kind, high detail, one call per kind. Returns the values with the photo they came from.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as {
      stage?: "classify" | "locate" | "extract";
      photos?: PhotoIn[];
      plates?: Partial<Record<PlateKind, PhotoIn[]>>;
    };
    const valid = (list?: PhotoIn[]) => (list || []).filter((p) => p && typeof p.attachmentId === "string" && typeof p.dataUrl === "string");
    if (visionMode() !== "openai") {
      return Response.json({ classes: [], boxes: {}, fields: [], skipped: 0, message: "Photo reading needs the OpenAI key." });
    }
    const stage = body.stage || "classify";
    if (stage === "classify") {
      const photos = valid(body.photos).slice(0, 20);
      const key = `classify:${id}:${photos.map((p) => p.attachmentId).sort().join(",")}`;
      const hit = cacheGet(key);
      if (hit) return Response.json({ ...(hit as object), cached: true });
      const result = await classifyPhotos(photos);
      cacheSet(key, result);
      return Response.json(result);
    }
    if (stage === "locate") {
      const photos = valid(body.photos).slice(0, 6);
      return Response.json({ boxes: await locatePlates(photos) });
    }
    const kinds: PlateKind[] = ["inverter", "battery", "panel"];
    const all = kinds.flatMap((k) => valid(body.plates?.[k]).map((p) => `${k}:${p.attachmentId}`));
    const key = `extract:${id}:${all.sort().join(",")}`;
    const hit = cacheGet(key);
    if (hit) return Response.json({ ...(hit as object), cached: true });
    const fields = (await Promise.all(kinds.map((k) => extractPlate(k, valid(body.plates?.[k]).slice(0, 3))))).flat();
    const result = { fields };
    cacheSet(key, result);
    return Response.json(result);
  });
}
