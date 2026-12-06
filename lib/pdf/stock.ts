import type { Order, ParRow, Supplier } from "@/lib/stock/types";
import { APP_NAME, ensure, footers, INNER, ink, line, M, muted, newPage, PAGE_H, PAGE_W, paper, pdfSafe, perthStamp, soft, startKit, sun, text, wrap, type Kit } from "./kit";

const sq = (s: string) => s.replaceAll("²", "2").replaceAll("³", "3");
const money = (n: number | null) => (n == null ? "-" : `$${n.toFixed(2)}`);

/** Purchase order PDF: header, supplier, delivery, lines with ex-GST prices, total. */
export async function renderPurchaseOrder(order: Order, supplier: Partial<Supplier>, when: Date): Promise<Uint8Array> {
  const kit = await startKit();
  const top = PAGE_H;
  kit.page.drawRectangle({ x: 0, y: top - 96, width: PAGE_W, height: 96, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 101, width: PAGE_W, height: 5, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 82, width: 60, height: 62 });
  const tx = M + (kit.logo ? 74 : 0);
  kit.page.drawText("PURCHASE ORDER", { x: tx, y: top - 44, size: 20, font: kit.bold, color: paper });
  kit.page.drawText(pdfSafe(order.po), { x: tx, y: top - 64, size: 13, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(`Infinity Electrical & Solar | ${perthStamp(new Date(order.createdAt))} (Perth)`), { x: tx, y: top - 80, size: 8, font: kit.font, color: paper });
  kit.y = top - 124;
  const colW = INNER / 2 - 8;
  const y0 = kit.y;
  text(kit, "Supplier", M, 8, { color: muted });
  text(kit, order.supplier, M, 11, { font: kit.bold, width: colW });
  if (supplier.account) text(kit, `Account: ${supplier.account}`, M, 9, { width: colW });
  if (supplier.email) text(kit, supplier.email, M, 9, { width: colW });
  const yl = kit.y;
  kit.y = y0;
  text(kit, "Deliver to", M + INNER / 2, 8, { color: muted });
  text(kit, order.delivery || "Workshop", M + INNER / 2, 10, { font: kit.bold, width: colW });
  text(kit, `Status: ${order.status.replace("_", " ")}`, M + INNER / 2, 9, { width: colW });
  kit.y = Math.min(yl, kit.y) - 14;
  const cols = [
    { h: "SKU", w: 0.17 },
    { h: "Description", w: 0.45 },
    { h: "Unit", w: 0.08 },
    { h: "Qty", w: 0.08 },
    { h: "Unit ex GST", w: 0.11 },
    { h: "Total ex GST", w: 0.11 },
  ].map((c) => ({ ...c, w: c.w * INNER }));
  const row = (cells: string[], bold: boolean) => {
    const size = 8;
    const t = cells.map((c, i) => wrap(bold ? kit.bold : kit.font, sq(c), size, cols[i].w - 6));
    const h = Math.max(...t.map((x) => x.length)) * (size + 2) + 6;
    if (kit.y - h < 70) {
      newPage(kit);
      row(cols.map((c) => c.h), true);
    }
    kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color: bold ? soft : paper, borderColor: line, borderWidth: 0.5 });
    let x = M;
    t.forEach((ls, i) => {
      ls.forEach((l, k) => {
        const right = i >= 3;
        const w = (bold ? kit.bold : kit.font).widthOfTextAtSize(l, size);
        kit.page.drawText(l, { x: right ? x + cols[i].w - 3 - w : x + 3, y: kit.y - 3 - size - k * (size + 2), size, font: bold ? kit.bold : kit.font, color: ink });
      });
      x += cols[i].w;
    });
    kit.y -= h;
  };
  row(cols.map((c) => c.h), true);
  for (const l of order.lines) row([l.sku || "-", l.description, l.unit, String(l.qty), money(l.price), l.price == null ? "-" : money(l.price * l.qty)], false);
  ensure(kit, 60);
  kit.y -= 8;
  const total = `Total ex GST: ${money(order.total)}`;
  kit.page.drawText(total, { x: M + INNER - kit.bold.widthOfTextAtSize(total, 11), y: kit.y - 11, size: 11, font: kit.bold, color: ink });
  kit.y -= 18;
  const unpriced = order.lines.filter((l) => l.price == null).length;
  if (unpriced) text(kit, `${unpriced} line(s) without a known price: please confirm pricing.`, M, 8, { color: muted });
  text(kit, "Prices are our last known ex-GST prices; please invoice at your current agreed price and quote this PO number.", M, 8, { color: muted });
  if (order.notes) {
    kit.y -= 6;
    text(kit, "Notes", M, 8, { color: muted });
    text(kit, order.notes, M, 9);
  }
  footers(kit, `${APP_NAME} | ${order.po} | ${order.supplier}`, perthStamp(when));
  return kit.doc.save();
}

/** A4 label sheet, 3 x 8 labels of 70 x 37 mm, in bin order. One label per par item. */
export async function renderBinLabels(vanName: string, pars: ParRow[]): Promise<Uint8Array> {
  const kit = await startKit();
  const mm = 72 / 25.4;
  const W = 70 * mm, H = 37 * mm, cols = 3, rows = 8;
  const top = PAGE_H - (PAGE_H - rows * H) / 2;
  const left = (PAGE_W - cols * W) / 2;
  const sorted = [...pars].sort((a, b) => (a.bin || "~").localeCompare(b.bin || "~") || a.description.localeCompare(b.description));
  sorted.forEach((p, i) => {
    const slot = i % (cols * rows);
    if (i > 0 && slot === 0) newPage(kit);
    const x = left + (slot % cols) * W;
    const y = top - Math.floor(slot / cols) * H;
    const pg = kit.page;
    pg.drawRectangle({ x: x + 3, y: y - H + 3, width: W - 6, height: H - 6, borderColor: line, borderWidth: 0.4 });
    pg.drawRectangle({ x: x + 3, y: y - 22, width: W - 6, height: 19, color: ink });
    pg.drawText(pdfSafe(p.bin || "NO BIN"), { x: x + 8, y: y - 17, size: 13, font: kit.bold, color: sun });
    const v = pdfSafe(vanName).slice(0, 22);
    pg.drawText(v, { x: x + W - 8 - kit.font.widthOfTextAtSize(v, 6.5), y: y - 15, size: 6.5, font: kit.font, color: paper });
    wrap(kit.bold, sq(p.description), 8.5, W - 16).slice(0, 3).forEach((l, k) => pg.drawText(l, { x: x + 8, y: y - 34 - k * 10.5, size: 8.5, font: kit.bold, color: ink }));
    const foot = pdfSafe(`${p.sku ? p.sku + " | " : ""}min ${p.min} / target ${p.target} ${p.unit}`).slice(0, 60);
    pg.drawText(foot, { x: x + 8, y: y - H + 9, size: 6.5, font: kit.font, color: muted });
  });
  if (!sorted.length) text(kit, "No par items for this van yet.", M, 12);
  return kit.doc.save();
}
