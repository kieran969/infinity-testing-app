import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { loadPublicFile } from "@/lib/storage";

export const APP_NAME = "Infinity App";
export const ink = rgb(0x12 / 255, 0x12 / 255, 0x12 / 255);
export const sun = rgb(0xf8 / 255, 0xc3 / 255, 0x21 / 255);
export const paper = rgb(1, 1, 1);
export const muted = rgb(0.4, 0.4, 0.38);
export const danger = rgb(0.72, 0.13, 0.13);
export const ok = rgb(0.13, 0.45, 0.25);
export const amber = rgb(0.85, 0.55, 0.05);
export const line = rgb(0.86, 0.85, 0.82);
export const soft = rgb(0.965, 0.96, 0.94);

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const M = 36;
export const INNER = PAGE_W - M * 2;

export function pdfSafe(value: string): string {
  return value
    .replaceAll("Ω", " ohm")
    .replaceAll("Δ", "d")
    .replaceAll("→", "->")
    .replaceAll("–", "-")
    .replaceAll("—", "-")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replaceAll("’", "'")
    .replaceAll("‘", "'")
    .replaceAll("·", "|")
    .replaceAll("±", "+/-")
    .replaceAll("×", "x")
    .replaceAll("≥", ">=")
    .replaceAll("≤", "<=")
    .replace(/[^\x20-\x7E\n]/g, "");
}

export function wrap(font: PDFFont, raw: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfSafe(raw).split("\n")) {
    let lineText = "";
    for (const word of para.split(/\s+/)) {
      const next = lineText ? `${lineText} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && lineText) {
        out.push(lineText);
        lineText = word;
      } else lineText = next;
    }
    out.push(lineText);
  }
  return out;
}

export type Kit = {
  doc: PDFDocument;
  font: PDFFont;
  bold: PDFFont;
  logo?: PDFImage;
  page: PDFPage;
  y: number;
  /** Called for every new page after the first (continuation header). */
  onPage?: (kit: Kit) => void;
};

export async function startKit(): Promise<Kit> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | undefined;
  try {
    logo = await doc.embedPng(await loadPublicFile("/brand/logo.png"));
  } catch {
    logo = undefined;
  }
  const page = doc.addPage([PAGE_W, PAGE_H]);
  return { doc, font, bold, logo, page, y: PAGE_H - M };
}

export function newPage(kit: Kit): void {
  kit.page = kit.doc.addPage([PAGE_W, PAGE_H]);
  kit.y = PAGE_H - M;
  kit.onPage?.(kit);
}

export function ensure(kit: Kit, need: number): void {
  if (kit.y - need < 52) newPage(kit);
}

export function text(kit: Kit, raw: string, x: number, size: number, opts: { font?: PDFFont; color?: RGB; width?: number; gap?: number } = {}): number {
  const font = opts.font || kit.font;
  const lines = wrap(font, raw, size, opts.width ?? INNER - (x - M));
  for (const l of lines) {
    kit.page.drawText(l, { x, y: kit.y - size, size, font, color: opts.color || ink });
    kit.y -= size + (opts.gap ?? 3);
  }
  return lines.length;
}

/** Single-line label shrunk to fit a width. */
export function fitLabel(kit: Kit, raw: string, x: number, y: number, width: number, size = 7.5, color: RGB = muted): void {
  let s = size;
  const t = pdfSafe(raw);
  while (s > 5.5 && kit.font.widthOfTextAtSize(t, s) > width) s -= 0.25;
  let out = t;
  while (kit.font.widthOfTextAtSize(out, s) > width && out.length > 4) out = out.slice(0, -2);
  kit.page.drawText(out === t ? t : `${out}..`, { x, y, size: s, font: kit.font, color });
}

/** Text height without drawing. */
export function measure(font: PDFFont, raw: string, size: number, width: number, gap = 3): number {
  return wrap(font, raw, size, width).length * (size + gap);
}

export function sectionBar(kit: Kit, title: string): void {
  ensure(kit, 40);
  kit.y -= 8;
  kit.page.drawRectangle({ x: M, y: kit.y - 18, width: INNER, height: 18, color: ink });
  kit.page.drawRectangle({ x: M, y: kit.y - 18, width: 4, height: 18, color: sun });
  kit.page.drawText(pdfSafe(title.toUpperCase()), { x: M + 10, y: kit.y - 13, size: 9.5, font: kit.bold, color: paper });
  kit.y -= 24;
}

export function pill(kit: Kit, label: string, xRight: number, yTop: number, color: RGB, width = 52): void {
  const w = Math.max(width, kit.bold.widthOfTextAtSize(pdfSafe(label), 8) + 14);
  kit.page.drawRectangle({ x: xRight - w, y: yTop - 13, width: w, height: 13, color });
  const tw = kit.bold.widthOfTextAtSize(pdfSafe(label), 8);
  kit.page.drawText(pdfSafe(label), { x: xRight - w + (w - tw) / 2, y: yTop - 9.5, size: 8, font: kit.bold, color: paper });
}

export function answerColor(raw: string): RGB {
  const v = raw.toLowerCase();
  if (["yes", "pass", "low", "serviceable"].includes(v)) return ok;
  if (["no", "fail", "high", "extreme"].includes(v)) return danger;
  if (v === "medium") return amber;
  return muted;
}

export async function embedData(doc: PDFDocument, dataUrl?: string): Promise<PDFImage | null> {
  if (!dataUrl) return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpe?g));base64,(.+)$/);
  if (!match) return null;
  try {
    const bytes = Buffer.from(match[2], "base64");
    return match[1] === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch {
    return null;
  }
}

export function perthStamp(when: Date): string {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Perth",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(when);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

/** Footer on every page: left text, right text with page numbers. */
export function footers(kit: Kit, left: string, right: string): void {
  const pages = kit.doc.getPages();
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 34 }, end: { x: PAGE_W - M, y: 34 }, thickness: 0.6, color: line });
    p.drawText(pdfSafe(left).slice(0, 95), { x: M, y: 22, size: 7, font: kit.font, color: muted });
    const r = pdfSafe(`${right} | Page ${i + 1} of ${pages.length}`);
    p.drawText(r, { x: PAGE_W - M - kit.font.widthOfTextAtSize(r, 7), y: 22, size: 7, font: kit.font, color: muted });
  });
}

/** Draws an image fitted into a box, centred. Returns drawn height. */
export function fitImage(kit: Kit, img: PDFImage, x: number, yTop: number, w: number, h: number): void {
  const scale = Math.min(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  kit.page.drawImage(img, { x: x + (w - dw) / 2, y: yTop - h + (h - dh) / 2, width: dw, height: dh });
}
