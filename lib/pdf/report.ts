import type { RGB } from "pdf-lib";
import { company } from "@/config/company";
import { REPORT_PHOTO_SLOTS } from "@/config/forms/solar-report";
import { dynamicLimits, limitText } from "@/lib/sheets/derive";
import { flattenFields, getForm, signageFor, type FlatField } from "@/lib/sheets/load";
import { fieldWarning } from "@/lib/sheets/validate";
import type { FieldValue, SignageSectionState } from "@/lib/sheets/types";
import {
  amber, APP_NAME, fitLabel, danger, embedData, ensure, fitImage, footers, INNER, ink, line, M, measure, muted, ok, PAGE_H, PAGE_W, paper,
  pdfSafe, perthStamp, pill, sectionBar, soft, startKit, sun, text, type Kit,
} from "./kit";

export type ReportPhoto = { label: string; caption?: string; dataUrl?: string; attachmentId?: string };

type Input = {
  templateId: string;
  jobNumber: string;
  address: string;
  clientName: string;
  values: Record<string, FieldValue>;
  signage?: Record<string, SignageSectionState>;
  /** Data plate photos from the plates step. */
  platePhotos?: ReportPhoto[];
  when?: Date;
};

const SKIP_SECTIONS = new Set(["site", "system", "report-photos", "report-summary", "completion"]);

function v(values: Record<string, FieldValue>, id: string): string {
  return (values[id]?.value || "").trim();
}

function shownValue(flat: FlatField, value: FieldValue | undefined): string {
  const raw = (value?.value || "").trim();
  if (!raw) return "Not recorded";
  if (raw === "na") return `N/A${value?.naReason ? ` (${value.naReason})` : ""}`;
  if (flat.field.type === "passfail") return value?.note ? value.note : raw === "pass" ? "Pass" : raw === "fail" ? "Fail" : raw;
  if (flat.field.type === "date") return raw.replace("T", " ").replace(/^(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1");
  return `${raw}${flat.field.unit ? ` ${flat.field.unit}` : ""}`;
}

function status(flat: FlatField, values: Record<string, FieldValue>): { label: string; color: RGB } | null {
  const value = values[flat.id];
  const raw = (value?.value || "").trim();
  if (!raw) return { label: "-", color: muted };
  if (raw === "na") return { label: "N/A", color: muted };
  if (flat.field.type === "passfail") return raw === "pass" ? { label: "PASS", color: ok } : { label: "FAIL", color: danger };
  if (flat.field.type === "number") {
    const expected = flat.field.expectedField ? values[flat.repeatIndex ? `s${flat.repeatIndex}.${flat.field.expectedField}` : flat.field.expectedField]?.value : undefined;
    if (fieldWarning(flat.field, flat.id, raw, values, expected)) return { label: "CHECK", color: amber };
    const hasLimit = flat.field.minOk != null || flat.field.maxOk != null || flat.field.tolerancePercent != null || !!limitText(dynamicLimits(flat.id, values), flat.field.unit);
    return hasLimit ? { label: "PASS", color: ok } : null;
  }
  return null;
}

function limitFor(flat: FlatField, values: Record<string, FieldValue>): string {
  const f = flat.field;
  const parts: string[] = [];
  const dyn = f.type === "number" ? limitText(dynamicLimits(flat.id, values), f.unit) : "";
  if (dyn) parts.push(dyn.replace(/^Expected:?\s*/i, ""));
  else {
    if (f.minOk != null) parts.push(`>= ${f.minOk}${f.unit ? ` ${f.unit}` : ""}`);
    if (f.maxOk != null) parts.push(`<= ${f.maxOk}${f.unit ? ` ${f.unit}` : ""}`);
    if (f.tolerancePercent != null && f.expectedField) parts.push(`+/-${f.tolerancePercent}% of expected`);
  }
  return parts.join(", ");
}

function cover(kit: Kit, input: Input, title: string) {
  const values = input.values;
  kit.page.drawRectangle({ x: 0, y: PAGE_H - 170, width: PAGE_W, height: 170, color: ink });
  kit.page.drawRectangle({ x: 0, y: PAGE_H - 178, width: PAGE_W, height: 8, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: PAGE_H - 132, width: 92, height: 96 });
  const tx = M + (kit.logo ? 112 : 0);
  kit.page.drawText("INFINITY ELECTRICAL & SOLAR", { x: tx, y: PAGE_H - 52, size: 10, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(title), { x: tx, y: PAGE_H - 80, size: 20, font: kit.bold, color: paper });
  const sys = v(values, "systemSummary");
  if (sys) kit.page.drawText(pdfSafe(sys).slice(0, 70), { x: tx, y: PAGE_H - 102, size: 11, font: kit.font, color: paper });
  kit.page.drawText(pdfSafe(`${company.phone}  |  ${company.email}  |  Electrical contractor ${company.contractorLicence}`), {
    x: tx, y: PAGE_H - 128, size: 8, font: kit.font, color: paper,
  });
  kit.y = PAGE_H - 200;

  // Prepared for / details card
  const rows: [string, string][] = [
    ["Client", v(values, "clientName") || input.clientName],
    ["Site address", (v(values, "siteAddress") || input.address).replace(/\s*\n\s*/g, ", ")],
    ["Job number", `#${input.jobNumber}`],
    ["Date tested", shownValue({ id: "testedAt", field: { id: "testedAt", label: "", type: "date" } } as FlatField, values.testedAt) || "-"],
    ["Technician", v(values, "installerName") || "-"],
    ["Licence / SAA", [v(values, "installerLicence") ? `Licence ${v(values, "installerLicence")}` : "", v(values, "cecNumber") && v(values, "cecNumber") !== "na" ? `SAA ${v(values, "cecNumber")}` : ""].filter(Boolean).join("  |  ") || "-"],
  ];
  if (v(values, "nmi")) rows.push(["NMI", v(values, "nmi")]);
  const cardH = rows.length * 18 + 16;
  kit.page.drawRectangle({ x: M, y: kit.y - cardH, width: INNER - 150, height: cardH, color: soft });
  let y = kit.y - 18;
  for (const [label, value] of rows) {
    kit.page.drawText(label, { x: M + 12, y, size: 8, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value).slice(0, 62), { x: M + 90, y, size: 9.5, font: kit.bold, color: ink });
    y -= 18;
  }
  // Overall result badge
  const overall = v(values, "overallResult");
  const pass = overall === "pass";
  const bx = PAGE_W - M - 138;
  kit.page.drawRectangle({ x: bx, y: kit.y - cardH, width: 138, height: cardH, color: overall ? (pass ? ok : danger) : muted });
  kit.page.drawText("OVERALL RESULT", { x: bx + 14, y: kit.y - 24, size: 8, font: kit.bold, color: paper });
  const big = overall ? (pass ? "PASS" : "FAIL") : "-";
  kit.page.drawText(big, { x: bx + (138 - kit.bold.widthOfTextAtSize(big, 34)) / 2, y: kit.y - cardH / 2 - 16, size: 34, font: kit.bold, color: paper });
  kit.y -= cardH + 10;
}

function systemTable(kit: Kit, input: Input) {
  const flats = flattenFields(input.templateId, input.values).filter((f) => f.section.id === "system" && v(input.values, f.id) && v(input.values, f.id) !== "na");
  if (!flats.length) return;
  sectionBar(kit, "System summary");
  const colW = INNER / 2;
  for (let i = 0; i < flats.length; i += 2) {
    ensure(kit, 18);
    if ((i / 2) % 2 === 0) kit.page.drawRectangle({ x: M, y: kit.y - 16, width: INNER, height: 16, color: soft });
    for (let j = 0; j < 2 && i + j < flats.length; j++) {
      const flat = flats[i + j];
      const x = M + j * colW;
      fitLabel(kit, flat.field.label, x + 6, kit.y - 11, 118);
      kit.page.drawText(pdfSafe(shownValue(flat, input.values[flat.id])).slice(0, 32), { x: x + 128, y: kit.y - 11, size: 8.5, font: kit.bold, color: ink });
    }
    kit.y -= 16;
  }
}

function boxText(kit: Kit, title: string, body: string, accent = sun) {
  const h = measure(kit.font, body, 9, INNER - 24, 3.5) + 30;
  ensure(kit, h + 10);
  kit.y -= 6;
  kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color: soft });
  kit.page.drawRectangle({ x: M, y: kit.y - h, width: 4, height: h, color: accent });
  kit.page.drawText(pdfSafe(title.toUpperCase()), { x: M + 14, y: kit.y - 16, size: 8.5, font: kit.bold, color: ink });
  kit.y -= 24;
  text(kit, body, M + 14, 9, { width: INNER - 24, gap: 3.5 });
  kit.y -= 10;
}

function resultTables(kit: Kit, input: Input) {
  const flats = flattenFields(input.templateId, input.values).filter((f) => !SKIP_SECTIONS.has(f.section.id) && f.field.type !== "signature");
  let current = "";
  const cols = { test: M + 6, result: M + 250, limit: M + 360, status: PAGE_W - M - 4 };
  const head = () => {
    kit.page.drawRectangle({ x: M, y: kit.y - 14, width: INNER, height: 14, color: ink });
    kit.page.drawText("Test", { x: cols.test, y: kit.y - 10, size: 7.5, font: kit.bold, color: paper });
    kit.page.drawText("Result", { x: cols.result, y: kit.y - 10, size: 7.5, font: kit.bold, color: paper });
    kit.page.drawText("Limit / expected", { x: cols.limit, y: kit.y - 10, size: 7.5, font: kit.bold, color: paper });
    kit.page.drawText("Status", { x: cols.status - 44, y: kit.y - 10, size: 7.5, font: kit.bold, color: paper });
    kit.y -= 16;
  };
  let zebra = false;
  for (const flat of flats) {
    const group = flat.repeatIndex ? `${flat.section.title} - ${flat.section.repeat?.label || "Item"} ${flat.repeatIndex}` : flat.section.title;
    if (group !== current) {
      current = group;
      ensure(kit, 60);
      kit.y -= 8;
      kit.page.drawText(pdfSafe(group), { x: M, y: kit.y - 12, size: 11, font: kit.bold, color: ink });
      kit.page.drawRectangle({ x: M, y: kit.y - 17, width: 40, height: 2.5, color: sun });
      kit.y -= 24;
      head();
      zebra = false;
    }
    const value = input.values[flat.id];
    const shown = shownValue(flat, value);
    const lim = limitFor(flat, input.values);
    const h = Math.max(measure(kit.font, flat.field.label, 8, 236), measure(kit.bold, shown, 8, 104), measure(kit.font, lim, 7, 110), 10) + 6;
    if (kit.y - h < 52) {
      ensure(kit, h + 30);
      head();
    }
    if (zebra) kit.page.drawRectangle({ x: M, y: kit.y - h + 2, width: INNER, height: h, color: soft });
    zebra = !zebra;
    const y0 = kit.y;
    kit.y -= 2;
    text(kit, flat.field.label, cols.test, 8, { width: 236 });
    const yA = kit.y;
    kit.y = y0 - 2;
    text(kit, shown, cols.result, 8, { font: kit.bold, width: 104, color: shown === "Not recorded" ? muted : ink });
    const yB = kit.y;
    kit.y = y0 - 2;
    if (lim) text(kit, lim, cols.limit, 7, { width: 110, color: muted });
    const yC = kit.y;
    const st = status(flat, input.values);
    if (st && st.label !== "-") pill(kit, st.label, cols.status, y0 - 1, st.color, 40);
    kit.y = Math.min(yA, yB, yC, y0 - h);
  }
}

async function gallery(kit: Kit, input: Input) {
  const values = input.values;
  const form = getForm(input.templateId);
  const features = form?.template.features || [];
  const items: ReportPhoto[] = [];
  for (const slot of REPORT_PHOTO_SLOTS) {
    if (slot.when && !slot.when.some((w) => features.includes(w))) continue;
    if (slot.id === "photo.plates") {
      for (const plate of input.platePhotos || []) items.push(plate);
      if (values[slot.id]?.photoDataUrl) items.push({ label: slot.label, caption: v(values, slot.id), dataUrl: values[slot.id].photoDataUrl });
      if (!(input.platePhotos || []).length && !values[slot.id]?.photoDataUrl) items.push({ label: slot.label });
      continue;
    }
    items.push({ label: slot.label, caption: v(values, slot.id), dataUrl: values[slot.id]?.photoDataUrl });
  }
  for (const n of [1, 2, 3]) {
    const id = `photo.extra${n}`;
    if (values[id]?.photoDataUrl) items.push({ label: "Additional photo", caption: v(values, id), dataUrl: values[id].photoDataUrl });
  }
  if (!items.length) return;
  kit.y -= 4;
  const boxH = 170;
  ensure(kit, boxH + 70);
  sectionBar(kit, "Photo record");
  const w = (INNER - 14) / 2;
  for (let i = 0; i < items.length; i += 2) {
    ensure(kit, boxH + 40);
    const y0 = kit.y;
    for (let j = 0; j < 2 && i + j < items.length; j++) {
      const item = items[i + j];
      const x = M + j * (w + 14);
      kit.page.drawRectangle({ x, y: y0 - boxH, width: w, height: boxH, color: soft, borderColor: line, borderWidth: 0.6 });
      const img = await embedData(kit.doc, item.dataUrl);
      if (img) fitImage(kit, img, x + 4, y0 - 4, w - 8, boxH - 8);
      else {
        const t = "Photo not supplied";
        kit.page.drawText(t, { x: x + (w - kit.font.widthOfTextAtSize(t, 9)) / 2, y: y0 - boxH / 2, size: 9, font: kit.font, color: muted });
      }
      kit.page.drawRectangle({ x, y: y0 - boxH - 2, width: w, height: 3, color: sun });
      kit.page.drawText(pdfSafe(item.label), { x, y: y0 - boxH - 14, size: 8.5, font: kit.bold, color: ink });
      if (item.caption) kit.page.drawText(pdfSafe(item.caption).slice(0, 58), { x, y: y0 - boxH - 25, size: 7.5, font: kit.font, color: muted });
    }
    kit.y = y0 - boxH - 34;
  }
}

function signageSummary(kit: Kit, input: Input) {
  const sections = signageFor(input.templateId);
  const rows = sections.map((s) => {
    const state = input.signage?.[s.id];
    const label = state?.ai ? (state.ai.overall === "correct" ? "CORRECT" : state.overrideNote ? "NOTED" : "CHECK") : state?.manualTick ? "FITTED" : "-";
    return { title: s.title, label, note: state?.ai?.summary || state?.overrideNote || state?.manualNote || "" };
  });
  if (!rows.some((r) => r.label !== "-")) return;
  sectionBar(kit, "Signage and labels");
  for (const row of rows) {
    ensure(kit, 22);
    const y0 = kit.y;
    kit.page.drawText(pdfSafe(row.title), { x: M + 6, y: y0 - 11, size: 8.5, font: kit.bold, color: ink });
    if (row.label !== "-") pill(kit, row.label, PAGE_W - M - 4, y0 - 2, row.label === "CHECK" ? amber : ok, 56);
    kit.y -= 15;
    if (row.note) text(kit, row.note, M + 6, 7.5, { color: muted, width: INNER - 80 });
    kit.page.drawLine({ start: { x: M, y: kit.y }, end: { x: PAGE_W - M, y: kit.y }, thickness: 0.4, color: line });
    kit.y -= 4;
  }
}

async function signOff(kit: Kit, input: Input) {
  const values = input.values;
  ensure(kit, 150);
  sectionBar(kit, "Certification");
  text(
    kit,
    "I certify that the system was inspected and tested as recorded in this report, and that the results are a true record of the tests carried out on the date shown.",
    M + 4,
    8.5,
    { width: INNER - 8 },
  );
  kit.y -= 8;
  const y0 = kit.y;
  kit.page.drawRectangle({ x: M, y: y0 - 80, width: 220, height: 80, borderColor: line, borderWidth: 0.8, color: paper });
  const sig = await embedData(kit.doc, v(values, "signature"));
  if (sig) fitImage(kit, sig, M + 6, y0 - 4, 208, 72);
  const rows: [string, string][] = [
    ["Technician", v(values, "installerName")],
    ["Licence", v(values, "installerLicence")],
    ["SAA no.", v(values, "cecNumber") === "na" ? "N/A" : v(values, "cecNumber")],
    ["Contractor", `Infinity Electrical & Solar Pty Ltd (${company.contractorLicence})`],
    ["Date", shownValue({ id: "testedAt", field: { id: "testedAt", label: "", type: "date" } } as FlatField, values.testedAt)],
  ];
  let y = y0 - 14;
  for (const [label, value] of rows) {
    kit.page.drawText(label, { x: M + 240, y, size: 8, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value || "-").slice(0, 48), { x: M + 300, y, size: 9, font: kit.bold, color: ink });
    y -= 17;
  }
  kit.y = y0 - 92;
}

/** Client-facing solar test report. */
export async function renderReport(input: Input): Promise<Uint8Array> {
  const form = getForm(input.templateId);
  const meta = form?.template.form;
  const kit = await startKit();
  const title = meta?.title || "SOLAR TEST REPORT";
  cover(kit, input, title);
  kit.onPage = (k) => {
    k.page.drawRectangle({ x: 0, y: PAGE_H - 34, width: PAGE_W, height: 34, color: ink });
    k.page.drawRectangle({ x: 0, y: PAGE_H - 37, width: PAGE_W, height: 3, color: sun });
    if (k.logo) k.page.drawImage(k.logo, { x: M, y: PAGE_H - 31, width: 26, height: 27 });
    k.page.drawText(pdfSafe(`${title}  |  Job #${input.jobNumber}`), { x: M + 34, y: PAGE_H - 22, size: 9, font: k.bold, color: paper });
    k.y = PAGE_H - 50;
  };
  systemTable(kit, input);
  const recs = v(input.values, "recommendations");
  const defects = v(input.values, "defects");
  if (defects && !/^none\.?$/i.test(defects)) boxText(kit, "Defects found", defects, danger);
  if (recs) boxText(kit, "Recommendations", recs);
  if (v(input.values, "comments")) boxText(kit, "Comments", v(input.values, "comments"), muted);
  kit.y -= 4;
  ensure(kit, 110);
  sectionBar(kit, "Test results");
  resultTables(kit, input);
  signageSummary(kit, input);
  await gallery(kit, input);
  await signOff(kit, input);
  footers(
    kit,
    `Infinity Electrical & Solar Pty Ltd | ${company.contractorLicence} | ${company.phone} | Job #${input.jobNumber}`,
    `${meta?.code || "IES-TR-01"} | ${APP_NAME} | Generated ${perthStamp(input.when || new Date())}`,
  );
  return kit.doc.save();
}
