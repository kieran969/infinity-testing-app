import type { Variation } from "@/lib/site/types";
import { APP_NAME, ensure, fitImage, footers, INNER, ink, line, M, muted, newPage, PAGE_H, PAGE_W, paper, pdfSafe, perthStamp, sectionBar, soft, startKit, sun, text, wrap, type Kit } from "./kit";

export type Pic = { mime: string; base64: string };
const money = (n: number | null) => (n == null ? "Price to be confirmed" : `$${n.toFixed(2)}`);

async function embed(kit: Kit, p: Pic | null) {
  if (!p) return null;
  try {
    const bytes = Buffer.from(p.base64, "base64");
    return p.mime === "image/png" ? await kit.doc.embedPng(bytes) : await kit.doc.embedJpg(bytes);
  } catch {
    return null;
  }
}

/** Totals ex GST; unpriced lines are listed as "to be confirmed" and left out of the total. */
export function variationTotals(v: Pick<Variation, "lines">): { exGst: number; gst: number; incGst: number; unpriced: number } {
  const exGst = Math.round(v.lines.reduce((s, l) => s + (l.price == null ? 0 : l.price * l.qty), 0) * 100) / 100;
  const gst = Math.round(exGst * 10) / 100;
  return { exGst, gst, incGst: Math.round((exGst + gst) * 100) / 100, unpriced: v.lines.filter((l) => l.price == null).length };
}

/**
 * Signed variation / panel layout approval PDF: job, what changes and why, photos, marked-up layout,
 * customer name + signature + Perth time, and how it was signed (installer's phone or approve link).
 */
export async function renderVariation(v: Variation, pics: { photos: Pic[]; markup: Pic | null; signature: Pic | null }): Promise<Uint8Array> {
  const kit = await startKit();
  const top = PAGE_H;
  const title = v.kind === "layout" ? "PANEL LAYOUT CHANGE APPROVAL" : "VARIATION TO CONTRACT";
  kit.page.drawRectangle({ x: 0, y: top - 96, width: PAGE_W, height: 96, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 101, width: PAGE_W, height: 5, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 82, width: 60, height: 62 });
  const tx = M + (kit.logo ? 74 : 0);
  kit.page.drawText(title, { x: tx, y: top - 44, size: 18, font: kit.bold, color: paper });
  kit.page.drawText(pdfSafe(`Job ${v.jobNumber}`), { x: tx, y: top - 64, size: 13, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(`Infinity Electrical & Solar | ${v.status === "signed" ? "SIGNED" : "NOT YET SIGNED"} | Ref ${v.id}`), { x: tx, y: top - 80, size: 8, font: kit.font, color: paper });
  kit.onPage = (k) => {
    k.page.drawText(pdfSafe(`${title} | Job ${v.jobNumber}`), { x: M, y: PAGE_H - M - 8, size: 8, font: k.bold, color: muted });
    k.y = PAGE_H - M - 20;
  };
  kit.y = top - 122;
  text(kit, "Customer / site", M, 8, { color: muted });
  text(kit, [v.customer, v.address].filter(Boolean).join(" | ") || "-", M, 11, { font: kit.bold });
  text(kit, `Raised by ${v.createdByName} on ${perthStamp(new Date(v.createdAt))} (Perth)`, M, 9, { color: muted });

  if (v.kind === "variation") {
    sectionBar(kit, "Extra work");
    const cols = [0.52, 0.12, 0.16, 0.2].map((w) => w * INNER);
    const row = (cells: string[], head: boolean) => {
      const font = head ? kit.bold : kit.font;
      const t = cells.map((c, i) => wrap(font, c, 9, cols[i] - 8));
      const h = Math.max(...t.map((x) => x.length)) * 11 + 8;
      ensure(kit, h);
      kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color: head ? soft : paper, borderColor: line, borderWidth: 0.5 });
      let x = M;
      t.forEach((ls, i) => {
        ls.forEach((l, k) => {
          const w = font.widthOfTextAtSize(l, 9);
          kit.page.drawText(l, { x: i === 0 ? x + 4 : x + cols[i] - 4 - w, y: kit.y - 13 - k * 11, size: 9, font, color: ink });
        });
        x += cols[i];
      });
      kit.y -= h;
    };
    row(["Item", "Qty", "Unit ex GST", "Total ex GST"], true);
    for (const l of v.lines) row([`${l.name}${l.unit !== "each" ? ` (per ${l.unit})` : ""}`, String(l.qty), money(l.price), l.price == null ? "TBC" : `$${(l.price * l.qty).toFixed(2)}`], false);
    const t = variationTotals(v);
    kit.y -= 4;
    text(kit, `Total ex GST $${t.exGst.toFixed(2)} | GST $${t.gst.toFixed(2)} | Total inc GST $${t.incGst.toFixed(2)}`, M, 10, { font: kit.bold });
    if (t.unpriced) text(kit, `${t.unpriced} item(s) priced later by the office; they are not in the total above. The office will confirm the price before invoicing.`, M, 8.5, { color: muted });
    sectionBar(kit, "Why");
    text(kit, v.reason || "-", M, 10);
  } else if (v.layout) {
    sectionBar(kit, "What changes");
    text(kit, `Reason: ${v.layout.reasons.join(", ")}`, M, 10, { font: kit.bold });
    if (v.reason) text(kit, v.reason, M, 10);
    text(kit, `Production impact: ${v.layout.productionImpact || "None expected (installer's estimate)."}`, M, 10);
    const img = await embed(kit, pics.markup);
    if (img) {
      sectionBar(kit, "New panel positions (marked up)");
      const h = Math.min(380, (INNER * img.height) / img.width);
      ensure(kit, h + 8);
      fitImage(kit, img, M, kit.y, INNER, h);
      kit.y -= h + 8;
    }
  }

  if (pics.photos.length) {
    sectionBar(kit, "Photos");
    const w = (INNER - 12) / 3;
    const h = w * 0.75;
    for (let i = 0; i < pics.photos.length; i += 3) {
      ensure(kit, h + 6);
      for (let j = 0; j < 3 && i + j < pics.photos.length; j++) {
        const img = await embed(kit, pics.photos[i + j]);
        if (img) fitImage(kit, img, M + j * (w + 6), kit.y, w, h);
      }
      kit.y -= h + 6;
    }
  }

  sectionBar(kit, "Customer approval");
  text(
    kit,
    v.kind === "layout"
      ? "I approve the panel layout change shown above. I understand the installer's note on production impact."
      : "I approve the extra work listed above at the prices shown. Items marked 'to be confirmed' will be priced by Infinity before invoicing.",
    M, 9.5,
  );
  ensure(kit, 110);
  if (v.status === "signed") {
    const sig = await embed(kit, pics.signature);
    kit.page.drawRectangle({ x: M, y: kit.y - 80, width: INNER / 2, height: 80, borderColor: line, borderWidth: 0.8, color: paper });
    if (sig) fitImage(kit, sig, M + 4, kit.y - 4, INNER / 2 - 8, 72);
    const x2 = M + INNER / 2 + 12;
    const y0 = kit.y;
    text(kit, "Signed by", x2, 8, { color: muted });
    text(kit, v.signerName || "-", x2, 11, { font: kit.bold, width: INNER / 2 - 12 });
    text(kit, `${perthStamp(new Date(v.signedAt || v.createdAt))} (Perth)`, x2, 9, { width: INNER / 2 - 12 });
    text(kit, v.signedVia === "link" ? "Signed on the customer's own device (approve link)" : "Signed on the installer's phone", x2, 8.5, { color: muted, width: INNER / 2 - 12 });
    kit.y = Math.min(kit.y, y0 - 84);
  } else {
    text(kit, "Awaiting customer approval.", M, 11, { font: kit.bold });
  }
  footers(kit, `${APP_NAME} | ${title} | Job ${v.jobNumber}`, perthStamp(new Date(v.signedAt || v.createdAt)));
  return kit.doc.save();
}

/** Plain-text note for the ServiceM8 job diary (the PDF is attached alongside it). */
export function variationNote(v: Variation): string {
  const head = v.kind === "layout" ? "PANEL LAYOUT CHANGE APPROVED (customer signed)" : "VARIATION APPROVED (customer signed)";
  const lines = [head, `Signed by ${v.signerName} ${perthStamp(new Date(v.signedAt || v.createdAt))} Perth, ${v.signedVia === "link" ? "via approve link" : "on installer's phone"}. Raised by ${v.createdByName}.`];
  if (v.kind === "variation") {
    for (const l of v.lines) lines.push(`- ${l.qty} x ${l.name}${l.price == null ? " (price TBC by office)" : ` @ $${l.price.toFixed(2)} ex GST`}`);
    const t = variationTotals(v);
    lines.push(`Total ex GST $${t.exGst.toFixed(2)}${t.unpriced ? ` + ${t.unpriced} item(s) to price` : ""}.`, `Reason: ${v.reason}`);
  } else if (v.layout) {
    lines.push(`Reason: ${v.layout.reasons.join(", ")}${v.reason ? `. ${v.reason}` : ""}`, `Production impact: ${v.layout.productionImpact || "none expected"}`);
  }
  lines.push(`Signed PDF attached (ref ${v.id}).`);
  return lines.join("\n");
}
