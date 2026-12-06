import { withSession } from "@/lib/http";
import { addPhoto } from "@/lib/tech/flow";
import { ValidationError } from "@/lib/timesheets/types";

/** One photo/video/PDF from the phone's offline queue (multipart: file, clientId, jobUuid, source, lat, lng, at). */
export async function POST(request: Request) {
  return withSession(request, async (s) => {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !file || typeof file === "string") throw new ValidationError({ file: "No file." });
    const blob = file as Blob;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const get = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : undefined;
    };
    return Response.json(
      await addPhoto(s, { clientId: get("clientId"), jobUuid: get("jobUuid"), source: get("source"), lat: get("lat"), lng: get("lng"), at: get("at"), actAs: get("actAs"), bytes, contentType: blob.type || "image/jpeg" }),
    );
  });
}
