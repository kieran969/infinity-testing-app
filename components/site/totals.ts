import type { VarLine } from "@/lib/site/types";

export function variationTotalsClient(lines: Pick<VarLine, "qty" | "price">[]): { exGst: number; gst: number; incGst: number; unpriced: number } {
  const exGst = Math.round(lines.reduce((s, l) => s + (l.price == null ? 0 : l.price * l.qty), 0) * 100) / 100;
  const gst = Math.round(exGst * 10) / 100;
  return { exGst, gst, incGst: Math.round((exGst + gst) * 100) / 100, unpriced: lines.filter((l) => l.price == null).length };
}
