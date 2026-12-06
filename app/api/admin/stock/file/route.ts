import { withAdmin } from "@/lib/http";
import { renderBinLabels, renderPurchaseOrder } from "@/lib/pdf/stock";
import { toCsv } from "@/lib/stock/csv";
import { st } from "@/lib/stock/store";
import { addDays, perthDay } from "@/lib/timesheets/time";

/** Office downloads: ?kind=po-pdf|po-csv&id=…, pars-csv, labels&location=…, shrinkage-csv&from&to&period. */
export async function GET(request: Request) {
  return withAdmin(request, async () => {
    const q = new URL(request.url).searchParams;
    const kind = q.get("kind");
    const pdf = (bytes: Uint8Array, name: string) => new Response(bytes as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "no-store" } });
    const csv = (body: string, name: string) => new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
    if (kind === "po-pdf" || kind === "po-csv") {
      const order = await st("getOrder", String(q.get("id")));
      if (kind === "po-csv") return csv(await st("orderCsv", order.id), `${order.po}.csv`);
      const supplier = (await st("listSuppliers")).find((s) => s.name === order.supplier) || {};
      return pdf(await renderPurchaseOrder(order, supplier, new Date()), `${order.po}.pdf`);
    }
    if (kind === "pars-csv") return csv(await st("parsCsv"), `stock-pars-${perthDay()}.csv`);
    if (kind === "labels") {
      const loc = await st("getLocation", String(q.get("location")));
      return pdf(await renderBinLabels(loc.name, await st("listPars", loc.id)), `bin-labels-${loc.id}.pdf`);
    }
    if (kind === "shrinkage-csv") {
      const to = q.get("to") || perthDay();
      const from = q.get("from") || addDays(to, -90);
      const period = q.get("period") === "week" ? "week" : "month";
      const r = await st("shrinkage", { from, to, period });
      return csv(
        toCsv([["van", period, "counts", "missing_qty", "missing_value_ex_gst", "net_value_ex_gst"], ...r.rows.map((x) => [x.locationName, x.period, x.counts, x.missingQty, x.missingValue, x.netValue])]),
        `shrinkage-${from}-${to}.csv`,
      );
    }
    return Response.json({ error: "Unknown file." }, { status: 400 });
  });
}
