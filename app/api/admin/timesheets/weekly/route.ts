import { timingSafeEqual } from "crypto";
import { sessionFrom } from "@/lib/auth";
import { readEnv } from "@/lib/env";
import { renderTimesheetWeek } from "@/lib/pdf/timesheet";
import { weekCsv } from "@/lib/timesheets/calc";
import { loadWeek, mondayFor } from "@/lib/timesheets/week";

function bearerOk(request: Request): boolean {
  const want = readEnv("TIMESHEET_EXPORT_TOKEN");
  const got = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Weekly export for payroll automation: GET /api/admin/timesheets/weekly?week=YYYY-MM-DD&format=csv|pdf
 * Auth: Authorization: Bearer <TIMESHEET_EXPORT_TOKEN>, or an office/admin session. week = any day in the week (Mon–Sun).
 */
export async function GET(request: Request) {
  const session = sessionFrom(request.headers.get("cookie"));
  if (!bearerOk(request) && session?.role !== "admin") {
    return Response.json({ error: "Unauthorised." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  try {
    const url = new URL(request.url);
    const monday = mondayFor(url.searchParams.get("week"));
    const format = (url.searchParams.get("format") || "csv").toLowerCase();
    const { rows } = await loadWeek(monday);
    const name = `infinity-timesheets-week-${monday}`;
    if (format === "pdf") {
      const pdf = await renderTimesheetWeek(monday, rows);
      return new Response(pdf as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"`, "Cache-Control": "private, no-store" } });
    }
    if (format !== "csv") return Response.json({ error: "format must be csv or pdf." }, { status: 400 });
    return new Response(weekCsv(monday, rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "private, no-store" } });
  } catch (error) {
    const status = (error as { status?: number }).status || 500;
    return Response.json({ error: status === 503 ? (error as Error).message : "Export failed." }, { status });
  }
}
