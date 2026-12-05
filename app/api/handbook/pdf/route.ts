import { withSession } from "@/lib/http";
import { hb } from "@/lib/handbook/store";
import { renderHandbook } from "@/lib/pdf/handbook";

/** The whole handbook as one PDF (what the signed-in person can see). */
export async function GET(request: Request) {
  return withSession(request, async (s) => {
    const pages = await hb("all", s.role === "admin");
    if (!pages.length) return Response.json({ error: "The handbook has not been uploaded yet." }, { status: 404 });
    const pdf = await renderHandbook(pages, new Date());
    return new Response(pdf as BodyInit, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Infinity-Handbook.pdf"`, "Cache-Control": "private, no-store" },
    });
  });
}
