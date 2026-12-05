import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { company } from "@/config/company";
import { loadPublicFile } from "@/lib/storage";
import type { WeekRow } from "@/lib/timesheets/calc";
import { addDays } from "@/lib/timesheets/time";
import { APP_NAME, danger, ink, line, muted, pdfSafe, perthStamp, soft, sun, amber } from "./kit";

const W = 841.89;
const H = 595.28;
const M = 28;
const fmtDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Landscape A4 week sheet: grid of hours per person per day, leave, flags, then a detail list. */
export async function renderTimesheetWeek(monday: string, rows: WeekRow[], when = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo;
  try {
    logo = await doc.embedPng(await loadPublicFile("/brand/logo.png"));
  } catch {
    logo = undefined;
  }
  let page = doc.addPage([W, H]);
  const t = (s: string, x: number, y: number, size = 8, f = font, color = ink) => page.drawText(pdfSafe(s), { x, y, size, font: f, color });
  const header = () => {
    page.drawRectangle({ x: 0, y: H - 64, width: W, height: 64, color: ink });
    page.drawRectangle({ x: 0, y: H - 68, width: W, height: 4, color: sun });
    if (logo) page.drawImage(logo, { x: M, y: H - 58, width: 48, height: 50 });
    t("WEEKLY TIMESHEET", M + 60, H - 30, 17, bold, rgb(1, 1, 1));
    t(`Week ${fmtDay(monday)} - ${fmtDay(addDays(monday, 6))}/${monday.slice(0, 4)}  |  Infinity Electrical & Solar Pty Ltd | ${company.contractorLicence}`, M + 60, H - 46, 9, bold, sun);
    t(`Generated ${perthStamp(when)} AWST`, W - M - 140, H - 30, 8, font, rgb(1, 1, 1));
  };
  header();
  const days = rows[0]?.days || [];
  const nameW = 140;
  const totW = 150;
  const dayW = (W - M * 2 - nameW - totW) / 7;
  let y = H - 90;
  // Column heads
  page.drawRectangle({ x: M, y: y - 6, width: W - M * 2, height: 20, color: soft });
  t("Staff", M + 4, y, 8.5, bold);
  days.forEach((d, i) => t(`${d.dayName} ${fmtDay(d.day)}${d.holiday ? " PH" : ""}`, M + nameW + i * dayW + 4, y, 8.5, bold, d.holiday ? amber : ink));
  t("Worked | Leave | Total", M + nameW + 7 * dayW + 4, y, 8.5, bold);
  y -= 22;
  for (const r of rows) {
    const rowH = 46;
    if (y - rowH < 60) {
      page = doc.addPage([W, H]);
      header();
      y = H - 90;
    }
    page.drawLine({ start: { x: M, y: y - rowH + 12 }, end: { x: W - M, y: y - rowH + 12 }, thickness: 0.5, color: line });
    t(r.name, M + 4, y, 9, bold);
    if (r.flagged) t(`${r.flagged} flagged`, M + 4, y - 12, 7.5, font, danger);
    r.days.forEach((c, i) => {
      const x = M + nameW + i * dayW + 4;
      let yy = y;
      if (c.start) {
        t(`${c.hours.toFixed(2)} h`, x, yy, 9, bold);
        yy -= 10;
        t(`${c.start}-${c.end || "..."}${c.breakMin ? ` b${c.breakMin}` : ""}`, x, yy, 7, font, muted);
        yy -= 9;
      }
      for (const l of c.leave) {
        t(`${l.label} ${l.hours}h${l.status === "pending" ? " (pending)" : ""}`, x, yy, 7, bold, l.status === "pending" ? amber : rgb(0.13, 0.35, 0.65));
        yy -= 9;
      }
      if (c.flags.length) t(c.flags.join(", ").slice(0, 34), x, yy, 6, font, danger);
    });
    const tx = M + nameW + 7 * dayW + 4;
    t(`${r.worked.toFixed(2)} | ${r.leaveTotal.toFixed(2)} | ${r.total.toFixed(2)}`, tx, y, 9, bold);
    const lv = Object.entries(r.leave).map(([k, v]) => `${k} ${v}`).join(", ");
    if (lv) t(lv.slice(0, 40), tx, y - 12, 7, font, muted);
    y -= rowH;
  }
  y -= 4;
  const foot = "Hours exclude breaks. Leave: a full working day = standard day hours; weekends and WA public holidays (PH) count 0. Flags: late in/out = time typed after a reminder; edited = changed by the office (see audit trail); offline = sent later from the phone queue; no GPS = location not shared.";
  let fy = Math.max(y, 50);
  let lineText = "";
  for (const word of foot.split(" ")) {
    const next = lineText ? `${lineText} ${word}` : word;
    if (font.widthOfTextAtSize(next, 7) > W - M * 2) {
      t(lineText, M, fy, 7, font, muted);
      fy -= 9;
      lineText = word;
    } else lineText = next;
  }
  if (lineText) t(lineText, M, fy, 7, font, muted);

  // Detail pages: GPS links and notes per entry
  page = doc.addPage([W, H]);
  header();
  y = H - 90;
  t("Detail", M, y, 11, bold);
  y -= 16;
  for (const r of rows) {
    for (const c of r.days) {
      if (!c.start && !c.leave.length) continue;
      if (y < 50) {
        page = doc.addPage([W, H]);
        header();
        y = H - 90;
      }
      const leave = c.leave.map((l) => `${l.label} ${l.hours}h ${l.status}`).join("; ");
      const gps = [c.startMap ? `in ${c.startMap.replace("https://maps.google.com/?q=", "")}${c.startAcc != null ? ` +/-${c.startAcc}m` : ""}` : "", c.endMap ? `out ${c.endMap.replace("https://maps.google.com/?q=", "")}${c.endAcc != null ? ` +/-${c.endAcc}m` : ""}` : ""].filter(Boolean).join("  ");
      t(`${r.name}`, M, y, 8, bold);
      t(`${c.dayName} ${fmtDay(c.day)}`, M + 120, y, 8);
      t(c.start ? `${c.start}-${c.end || "..."} break ${c.breakMin}m = ${c.hours.toFixed(2)}h` : "", M + 175, y, 8);
      t(leave, M + 330, y, 8, font, rgb(0.13, 0.35, 0.65));
      t(gps.slice(0, 70), M + 470, y, 7, font, muted);
      if (c.flags.length) t(c.flags.join(", "), M + 700, y, 7, font, danger);
      y -= 12;
      if (c.note) {
        t(`Note: ${c.note}`.slice(0, 140), M + 175, y, 7, font, muted);
        y -= 11;
      }
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText(pdfSafe(`${APP_NAME} | Timesheet week ${monday} | Page ${i + 1} of ${pages.length}`), { x: M, y: 16, size: 7, font, color: muted });
  });
  return doc.save();
}
