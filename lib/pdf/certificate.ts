import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from "pdf-lib";
import { credentials } from "@/lib/staff";
import { company } from "@/config/company";
import { theme, GUIDANCE_DISCLAIMER } from "@/config/theme";
import { loadPublicFile } from "@/lib/storage";
import { flattenFields, signageFor, type FlatField } from "@/lib/sheets/load";
import { rangeWarning } from "@/lib/sheets/validate";
import type { FieldValue, SignageSectionState } from "@/lib/sheets/types";

const ink = rgb(0x12 / 255, 0x12 / 255, 0x12 / 255);
const sun = rgb(0xf8 / 255, 0xc3 / 255, 0x21 / 255);
const paper = rgb(1, 1, 1);
const muted = rgb(0.36, 0.35, 0.32);
const danger = rgb(0.63, 0.17, 0.17);
const ok = rgb(0.12, 0.42, 0.23);
const line = rgb(0.89, 0.88, 0.84);

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 36;

type Ctx = {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  font: PDFFont;
  bold: PDFFont;
  logo?: PDFImage;
};

function pdfSafe(value: string): string {
  return value
    .replaceAll("Ω", " ohm")
    .replaceAll("Δ", "d")
    .replaceAll("–", "-")
    .replaceAll("—", "-")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replaceAll("’", "'")
    .replaceAll("·", "|")
    .replace(/[^\x20-\x7E\n]/g, "");
}

function newPage(ctx: Ctx): Ctx {
  const page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  drawChrome(page, ctx.font, ctx.bold, ctx.logo);
  return { ...ctx, page, y: PAGE_H - 86 };
}

function ensure(ctx: Ctx, need: number): Ctx {
  if (ctx.y - need < 48) return newPage(ctx);
  return ctx;
}

function drawChrome(page: PDFPage, font: PDFFont, bold: PDFFont, logo?: PDFImage) {
  page.drawRectangle({ x: 0, y: PAGE_H - 72, width: PAGE_W, height: 72, color: ink });
  page.drawRectangle({ x: 0, y: PAGE_H - 78, width: PAGE_W, height: 6, color: sun });
  if (logo) page.drawImage(logo, { x: MARGIN, y: PAGE_H - 62, width: 42, height: 44 });
  const textX = MARGIN + (logo ? 52 : 0);
  page.drawText(company.lockup, { x: textX, y: PAGE_H - 36, size: 16, font: bold, color: paper });
  page.drawText(company.lockupSub, { x: textX, y: PAGE_H - 52, size: 9, font: bold, color: sun });
  page.drawText("TEST & COMMISSIONING CERTIFICATE", {
    x: 330,
    y: PAGE_H - 40,
    size: 8,
    font: bold,
    color: sun,
  });
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 32, color: ink });
  page.drawRectangle({ x: 0, y: 32, width: PAGE_W, height: 3, color: sun });
  page.drawText(pdfSafe(`${company.legalName}  |  ${company.address}  |  ${company.contractorLicence}`), {
    x: MARGIN,
    y: 13,
    size: 7,
    font,
    color: paper,
  });
}

function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && current) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function text(ctx: Ctx, value: string, x: number, size: number, font: PDFFont, color = ink, width = PAGE_W - MARGIN * 2): Ctx {
  const lines = wrap(font, pdfSafe(value), size, width);
  for (const lineText of lines) {
    ctx = ensure(ctx, size + 3);
    ctx.page.drawText(lineText, { x, y: ctx.y - size, size, font, color });
    ctx.y -= size + 3;
  }
  return ctx;
}

function displayValue(flat: FlatField, value: FieldValue | undefined): string {
  const raw = value?.value?.trim() || "";
  if (!raw) return "—";
  if (flat.field.type === "passfail") {
    if (raw === "pass") return "PASS";
    if (raw === "fail") return "FAIL";
    if (raw === "na") return `N/A — ${value?.naReason || ""}`.trim();
  }
  if (flat.field.type === "signature") return "Signed";
  if (raw === "na") return `N/A — ${value?.naReason || ""}`.trim();
  return flat.field.unit ? `${raw} ${flat.field.unit}` : raw;
}

function valueColor(raw: string | undefined) {
  if (raw === "pass") return ok;
  if (raw === "fail") return danger;
  return ink;
}

export async function renderCertificate(input: {
  templateName: string;
  templateId: string;
  jobNumber: string;
  address: string;
  clientName: string;
  values: Record<string, FieldValue>;
  signage: Record<string, SignageSectionState>;
  aiReview?: string;
  includeAiReview?: boolean;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | undefined;
  try {
    const bytes = await loadPublicFile("/brand/logo.png");
    logo = await doc.embedPng(bytes);
  } catch {
    logo = undefined;
  }
  const page = doc.addPage([PAGE_W, PAGE_H]);
  drawChrome(page, font, bold, logo);
  let ctx: Ctx = { doc, page, y: PAGE_H - 96, font, bold, logo };

  ctx.page.drawText(pdfSafe(input.templateName), { x: MARGIN, y: ctx.y - 16, size: 16, font: bold, color: ink });
  ctx.y -= 22;
  const result = input.values.overallResult?.value;
  const badge = result === "pass" ? "PASS" : result === "fail" ? "FAIL" : "INCOMPLETE";
  const badgeColor = result === "fail" ? danger : ink;
  const badgeBg = result === "fail" ? rgb(0.98, 0.9, 0.9) : sun;
  ctx.page.drawRectangle({ x: MARGIN, y: ctx.y - 18, width: 72, height: 18, color: badgeBg });
  ctx.page.drawText(badge, { x: MARGIN + 8, y: ctx.y - 13, size: 11, font: bold, color: badgeColor });
  ctx.y -= 28;

  const meta = [
    ["Client", input.clientName || input.values.clientName?.value || ""],
    ["Address", input.address || input.values.siteAddress?.value || ""],
    ["Job", input.jobNumber],
    ["NMI", input.values.nmi?.value || ""],
    ["Electrician", input.values.installerName?.value || ""],
    ["Licence", input.values.installerLicence?.value || ""],
    ["Contractor", input.values.contractorLicence?.value || company.contractorLicence],
    ["SAA", input.values.cecNumber?.value === "na" ? "N/A" : input.values.cecNumber?.value || ""],
    ["Tested", input.values.testedAt?.value || ""],
    ["NOC", input.values.nocNumber?.value === "na" ? input.values.nocNumber?.naReason || "N/A" : input.values.nocNumber?.value || ""],
    ["ESC", input.values.escNumber?.value === "na" ? input.values.escNumber?.naReason || "N/A" : input.values.escNumber?.value || ""],
  ];
  for (const [k, v] of meta) {
    ctx = ensure(ctx, 14);
    ctx.page.drawText(k, { x: MARGIN, y: ctx.y - 10, size: 8, font: bold, color: muted });
    ctx.page.drawText(pdfSafe(v || "-").slice(0, 90), { x: MARGIN + 78, y: ctx.y - 10, size: 9, font, color: ink });
    ctx.y -= 13;
  }
  ctx.y -= 8;

  const flats = flattenFields(input.templateId, input.values);
  let lastSection = "";
  for (const flat of flats) {
    if (flat.field.type === "signature") continue;
    if (flat.section.id !== lastSection) {
      lastSection = flat.section.id;
      ctx = ensure(ctx, 28);
      ctx.y -= 6;
      ctx.page.drawRectangle({ x: MARGIN, y: ctx.y - 16, width: PAGE_W - MARGIN * 2, height: 16, color: ink });
      const title = flat.section.mandatory ? `${flat.section.title.toUpperCase()}  |  MANDATORY` : flat.section.title.toUpperCase();
      ctx.page.drawText(pdfSafe(title).slice(0, 78), { x: MARGIN + 6, y: ctx.y - 12, size: 8, font: bold, color: sun });
      ctx.y -= 20;
      if (flat.section.standard) {
        ctx = text(ctx, flat.section.standard, MARGIN, 7, font, muted);
      }
    }
    if (flat.repeatIndex && flat.field.id === flat.section.fields[0]?.id) {
      ctx = ensure(ctx, 14);
      ctx.page.drawText(pdfSafe(`${flat.section.repeat?.label || "Item"} ${flat.repeatIndex}`), {
        x: MARGIN,
        y: ctx.y - 10,
        size: 9,
        font: bold,
        color: ink,
      });
      ctx.y -= 13;
    }
    const value = input.values[flat.id];
    const shown = displayValue(flat, value);
    const label = flat.field.label;
    ctx = ensure(ctx, 16);
    ctx.page.drawText(pdfSafe(label).slice(0, 62), { x: MARGIN, y: ctx.y - 10, size: 8, font, color: muted });
    const color = valueColor(value?.value);
    ctx.page.drawText(pdfSafe(shown).slice(0, 48), { x: 300, y: ctx.y - 10, size: 9, font: bold, color });
    ctx.y -= 12;
    if (flat.field.type === "number" && value?.value && value.value !== "na") {
      const expectedId = flat.field.expectedField
        ? flat.repeatIndex
          ? `s${flat.repeatIndex}.${flat.field.expectedField}`
          : flat.field.expectedField
        : "";
      const warn = rangeWarning(flat.field, value.value, expectedId ? input.values[expectedId]?.value : undefined);
      if (warn) {
        ctx = text(ctx, `Out of range: ${warn}`, 300, 7, bold, danger, 240);
      }
    }
    if (value?.note) ctx = text(ctx, `Note: ${value.note}`, MARGIN + 8, 7, font, muted, 500);
    if (value?.source) {
      ctx = text(ctx, `Source: ${value.source.label} (${value.source.confidence})`, MARGIN + 8, 7, font, muted, 500);
    }
    const photo = await embedData(doc, value?.photoDataUrl);
    if (photo) {
      ctx = ensure(ctx, 90);
      ctx.page.drawImage(photo, { x: 300, y: ctx.y - 80, width: 110, height: 74 });
      ctx.y -= 84;
    }
  }

  ctx = ensure(ctx, 28);
  ctx.y -= 8;
  ctx.page.drawRectangle({ x: MARGIN, y: ctx.y - 16, width: PAGE_W - MARGIN * 2, height: 16, color: ink });
  ctx.page.drawText("MANDATORY SIGNAGE & LABELS", { x: MARGIN + 6, y: ctx.y - 12, size: 8, font: bold, color: sun });
  ctx.y -= 22;
  for (const section of signageFor(input.templateId)) {
    const state = input.signage[section.id];
    ctx = ensure(ctx, 16);
    ctx.page.drawText(pdfSafe(section.title), { x: MARGIN, y: ctx.y - 11, size: 10, font: bold, color: ink });
    const photos = state?.photos || [];
    const overall = state?.ai?.overall;
    const noPhoto = photos.length === 0;
    const badgeText = noPhoto
      ? "NO PHOTO PROVIDED"
      : state?.fallbackManual
        ? state.manualNa
          ? "N/A"
          : state.manualTick
            ? "MANUAL PASS"
            : "MANUAL NOTE"
        : overall === "correct"
          ? "CORRECT"
          : overall === "needs_attention"
            ? "NEEDS ATTENTION"
            : "NOT CHECKED";
    ctx.page.drawText(badgeText, { x: 330, y: ctx.y - 11, size: 9, font: bold, color: noPhoto ? muted : overall === "needs_attention" ? danger : ok });
    ctx.y -= 14;
    if (state?.ai?.summary) ctx = text(ctx, state.ai.summary, MARGIN, 8, font, ink);
    for (const item of state?.ai?.items || []) {
      const sticker = section.stickers.find((s) => s.id === item.id);
      ctx = text(ctx, `${item.status.replaceAll("_", " ").toUpperCase()} — ${sticker?.name || item.id}: ${item.reason}`, MARGIN + 6, 7, font, item.status === "present" ? ok : danger, 510);
      if (item.status !== "present" && sticker) {
        ctx = text(ctx, `Required: ${sticker.wording} (${sticker.clause})`, MARGIN + 12, 7, font, muted, 500);
      }
    }
    if (state?.overrideNote) ctx = text(ctx, `Tech override: ${state.overrideNote}`, MARGIN, 8, bold, ink);
    if (state?.manualNote) ctx = text(ctx, `Note: ${state.manualNote}`, MARGIN, 8, font, ink);
    if (noPhoto) ctx = text(ctx, "No photo provided.", MARGIN, 8, font, muted);
    for (const photo of photos.slice(0, 2)) {
      const img = await embedData(doc, photo.dataUrl);
      if (!img) continue;
      ctx = ensure(ctx, 100);
      ctx.page.drawImage(img, { x: MARGIN, y: ctx.y - 92, width: 140, height: 88 });
      ctx.y -= 98;
    }
  }

  if (input.includeAiReview && input.aiReview) {
    ctx = ensure(ctx, 28);
    ctx.y -= 8;
    ctx.page.drawRectangle({ x: MARGIN, y: ctx.y - 16, width: PAGE_W - MARGIN * 2, height: 16, color: ink });
    ctx.page.drawText("AI REVIEW  |  GUIDANCE ONLY", { x: MARGIN + 6, y: ctx.y - 12, size: 8, font: bold, color: sun });
    ctx.y -= 22;
    ctx = text(ctx, input.aiReview, MARGIN, 8, font, ink);
    ctx = text(ctx, "This review did not change the recorded results. The standards take precedence.", MARGIN, 7, font, muted);
  }

  const signature = await embedData(doc, input.values.signature?.value);
  ctx = ensure(ctx, 80);
  ctx.y -= 6;
  ctx.page.drawText("Signed", { x: MARGIN, y: ctx.y - 10, size: 8, font: bold, color: muted });
  ctx.y -= 12;
  if (signature) {
    ctx.page.drawImage(signature, { x: MARGIN, y: ctx.y - 48, width: 160, height: 44 });
    ctx.y -= 52;
  }
  ctx = text(ctx, input.values.installerName?.value || "", MARGIN, 9, bold, ink);
  ctx = text(ctx, credentials(input.values.installerLicence?.value, input.values.cecNumber?.value === "na" ? "" : input.values.cecNumber?.value) || "Licence -", MARGIN, 8, font, muted);
  ctx.y -= 6;
  ctx = text(ctx, GUIDANCE_DISCLAIMER, MARGIN, 7, font, muted, PAGE_W - MARGIN * 2);

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText(`Infinity App | Page ${i + 1} of ${pages.length}`, {
      x: PAGE_W - MARGIN - 110,
      y: 13,
      size: 8,
      font: bold,
      color: sun,
    });
  });

  return doc.save();
}

async function embedData(doc: PDFDocument, dataUrl?: string): Promise<PDFImage | null> {
  if (!dataUrl?.startsWith("data:image")) return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/);
  if (!match) return null;
  const bytes = Uint8Array.from(Buffer.from(match[2], "base64"));
  try {
    if (match[1] === "image/png") return await doc.embedPng(bytes);
    return await doc.embedJpg(bytes);
  } catch {
    return null;
  }
}

