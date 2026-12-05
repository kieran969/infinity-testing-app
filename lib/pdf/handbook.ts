import { parseMarkdown, plain, type Block, type ListItem } from "@/lib/handbook/markdown";
import type { HandbookPage } from "@/lib/handbook/search";
import { APP_NAME, ensure, footers, INNER, ink, line, M, measure, muted, newPage, PAGE_H, PAGE_W, paper, pdfSafe, perthStamp, soft, startKit, sun, text, wrap, type Kit } from "./kit";

/** The full handbook as a PDF: contents page, then each section on a new page (headings, lists, tables). */
export async function renderHandbook(pages: HandbookPage[], when: Date): Promise<Uint8Array> {
  const kit = await startKit();
  cover(kit, pages, when);
  for (const p of pages) {
    newPage(kit);
    for (const b of parseMarkdown(p.md)) block(kit, b);
  }
  footers(kit, `${APP_NAME} | Staff handbook | Internal, do not share`, perthStamp(when));
  return kit.doc.save();
}

function cover(kit: Kit, pages: HandbookPage[], when: Date) {
  const top = PAGE_H;
  kit.page.drawRectangle({ x: 0, y: top - 110, width: PAGE_W, height: 110, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 116, width: PAGE_W, height: 6, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 92, width: 70, height: 72 });
  const tx = M + (kit.logo ? 84 : 0);
  kit.page.drawText("STAFF HANDBOOK", { x: tx, y: top - 48, size: 22, font: kit.bold, color: paper });
  kit.page.drawText("Infinity Electrical & Solar", { x: tx, y: top - 68, size: 11, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(`Printed ${perthStamp(when)} (Perth). Internal: do not share outside the business.`), { x: tx, y: top - 84, size: 8, font: kit.font, color: paper });
  kit.y = top - 140;
  text(kit, "Contents", M, 13, { font: kit.bold });
  kit.y -= 4;
  pages.forEach((p, i) => {
    ensure(kit, 16);
    text(kit, `${i + 1}. ${p.title}${p.adminOnly ? " (office only)" : ""}`, M + 6, 9.5);
  });
}

function block(kit: Kit, b: Block) {
  switch (b.type) {
    case "h": {
      const size = b.level === 1 ? 15 : b.level === 2 ? 12 : 10.5;
      ensure(kit, size * 3 + 20);
      kit.y -= b.level === 1 ? 0 : 8;
      text(kit, plain(b.text), M, size, { font: kit.bold, gap: 4 });
      if (b.level === 1) {
        kit.page.drawRectangle({ x: M, y: kit.y - 2, width: 60, height: 3, color: sun });
        kit.y -= 10;
      }
      kit.y -= 2;
      return;
    }
    case "p":
      ensure(kit, 24);
      text(kit, plain(b.text), M, 9);
      kit.y -= 5;
      return;
    case "quote":
      ensure(kit, 24);
      {
        const h = measure(kit.font, plain(b.text), 9, INNER - 16);
        kit.page.drawRectangle({ x: M, y: kit.y - h - 4, width: 3, height: h + 4, color: sun });
        text(kit, plain(b.text), M + 12, 9, { color: muted, width: INNER - 16 });
      }
      kit.y -= 5;
      return;
    case "code":
      ensure(kit, 24);
      text(kit, b.text, M + 6, 8, { color: muted });
      kit.y -= 5;
      return;
    case "hr":
      ensure(kit, 12);
      kit.page.drawLine({ start: { x: M, y: kit.y - 4 }, end: { x: M + INNER, y: kit.y - 4 }, thickness: 0.6, color: line });
      kit.y -= 12;
      return;
    case "list":
      list(kit, b.items, b.ordered, 0);
      kit.y -= 4;
      return;
    case "table":
      table(kit, b.head, b.rows);
      kit.y -= 6;
  }
}

function list(kit: Kit, items: ListItem[], ordered: boolean, depth: number) {
  const x = M + 6 + depth * 14;
  items.forEach((it, i) => {
    ensure(kit, 14);
    const mark = it.ordered || ordered ? `${it.n || i + 1}.` : "-";
    kit.page.drawText(mark, { x, y: kit.y - 9, size: 9, font: kit.bold, color: ink });
    text(kit, plain(it.text), x + 16, 9, { width: INNER - (x + 16 - M) });
    kit.y -= 1;
    if (it.children.length) list(kit, it.children, false, depth + 1);
  });
}

function table(kit: Kit, head: string[], rows: string[][]) {
  const n = Math.max(head.length, ...rows.map((r) => r.length));
  const size = n > 4 ? 7 : 7.5;
  const lens = Array.from({ length: n }, (_, c) => Math.min(60, Math.max(6, ...[head, ...rows].map((r) => plain(r[c] || "").length))));
  const total = lens.reduce((a, b) => a + b, 0);
  const widths = lens.map((l) => (INNER * l) / total);
  const draw = (cells: string[], bold: boolean) => {
    const texts = Array.from({ length: n }, (_, c) => wrap(bold ? kit.bold : kit.font, plain(cells[c] || ""), size, widths[c] - 6));
    const h = Math.max(...texts.map((t) => t.length)) * (size + 2) + 6;
    if (kit.y - h < 52) {
      newPage(kit);
      if (!bold) draw(head, true);
    }
    kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color: bold ? soft : paper, borderColor: line, borderWidth: 0.5 });
    let x = M;
    texts.forEach((t, c) => {
      t.forEach((l, k) => kit.page.drawText(l, { x: x + 3, y: kit.y - 3 - size - k * (size + 2), size, font: bold ? kit.bold : kit.font, color: ink }));
      x += widths[c];
    });
    kit.y -= h;
  };
  ensure(kit, 40);
  draw(head, true);
  for (const r of rows) draw(r, false);
}
