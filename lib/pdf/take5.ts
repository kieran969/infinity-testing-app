import { company } from "@/config/company";
import { staffLine } from "@/lib/staff";
import { flattenFields, getForm, sectionsFor, fieldVisible } from "@/lib/sheets/load";
import type { FieldValue, SectionDef } from "@/lib/sheets/types";
import {
  answerColor, APP_NAME, fitLabel, danger, embedData, ensure, fitImage, footers, INNER, ink, line, M, measure, muted, ok, PAGE_H, PAGE_W,
  paper, pdfSafe, perthStamp, pill, sectionBar, soft, startKit, sun, text, type Kit,
} from "./kit";

type Input = { templateId: string; jobNumber: string; address: string; clientName: string; values: Record<string, FieldValue>; when?: Date };

function v(values: Record<string, FieldValue>, id: string): string {
  return (values[id]?.value || "").trim();
}

function header(kit: Kit, title: string, subtitle: string, meta: [string, string][], tech = "") {
  const top = PAGE_H;
  kit.page.drawRectangle({ x: 0, y: top - 92, width: PAGE_W, height: 92, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 98, width: PAGE_W, height: 6, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 80, width: 64, height: 66 });
  const tx = M + (kit.logo ? 76 : 0);
  kit.page.drawText(pdfSafe(title), { x: tx, y: top - 38, size: 19, font: kit.bold, color: paper });
  kit.page.drawText(pdfSafe(subtitle), { x: tx, y: top - 56, size: 10, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(`Infinity Electrical & Solar Pty Ltd | ${company.contractorLicence}`), { x: tx, y: top - 70, size: 8, font: kit.font, color: paper });
  if (tech) kit.page.drawText(pdfSafe(tech).slice(0, 62), { x: tx, y: top - 83, size: 8, font: kit.bold, color: sun });
  const bx = PAGE_W - M - 170;
  kit.page.drawRectangle({ x: bx, y: top - 84, width: 170, height: 72, color: paper });
  let y = top - 26;
  for (const [label, value] of meta.slice(0, 4)) {
    kit.page.drawText(pdfSafe(label), { x: bx + 8, y, size: 7, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value || "-").slice(0, 26), { x: bx + 66, y, size: 9, font: kit.bold, color: ink });
    y -= 16;
  }
  kit.y = top - 110;
}

function details(kit: Kit, section: SectionDef, values: Record<string, FieldValue>) {
  const fields = section.fields.filter((f) => !f.photoEvidence && fieldVisible(f, values));
  const colW = INNER / 2;
  let i = 0;
  while (i < fields.length) {
    const f = fields[i];
    const wide = f.type === "textarea" || f.type === "staffMulti" || v(values, f.id).length > 34;
    ensure(kit, 22);
    if (wide) {
      const shown = v(values, f.id).replace(/\s*\n\s*/g, "; ");
      const h = Math.max(18, measure(kit.bold, shown || "-", 8.5, INNER - 110) + 6);
      fitLabel(kit, f.label, M + 4, kit.y - 11, 100);
      const y0 = kit.y;
      kit.y -= 3;
      text(kit, shown || "-", M + 110, 8.5, { font: kit.bold, width: INNER - 114 });
      kit.y = y0 - h;
      kit.page.drawLine({ start: { x: M, y: kit.y + 2 }, end: { x: PAGE_W - M, y: kit.y + 2 }, thickness: 0.4, color: line });
      i += 1;
      continue;
    }
    const pair = [f];
    const next = fields[i + 1];
    if (next && next.type !== "textarea" && v(values, next.id).length <= 34) pair.push(next);
    pair.forEach((pf, j) => {
      const x = M + j * colW;
      fitLabel(kit, pf.label.replace(/ \/ work order number$/, ""), x + 4, kit.y - 11, 92);
      kit.page.drawText(pdfSafe(v(values, pf.id) || "-").slice(0, 40), { x: x + 100, y: kit.y - 11, size: 8.5, font: kit.bold, color: ink });
    });
    kit.y -= 18;
    kit.page.drawLine({ start: { x: M, y: kit.y + 2 }, end: { x: PAGE_W - M, y: kit.y + 2 }, thickness: 0.4, color: line });
    i += pair.length;
  }
}

function checks(kit: Kit, templateId: string, section: SectionDef, values: Record<string, FieldValue>) {
  const flats = flattenFields(templateId, values).filter((flat) => flat.section.id === section.id);
  for (const flat of flats) {
    const raw = v(values, flat.id);
    const indent = flat.field.showIf ? 14 : 0;
    const shown = flat.field.type === "multi" ? [raw, values[flat.id]?.note].filter(Boolean).join("; ") : raw;
    const labelW = INNER - 90 - indent;
    const h = Math.max(16, measure(kit.font, flat.field.label, 8.5, labelW) + 4);
    ensure(kit, h + 12);
    const y0 = kit.y;
    kit.y -= 3;
    text(kit, flat.field.label, M + 4 + indent, 8.5, { width: labelW });
    if (flat.field.type === "choice") pill(kit, raw || "-", PAGE_W - M - 2, y0 - 2, raw ? answerColor(raw) : muted);
    else {
      kit.y = y0 - 3;
      text(kit, shown || "-", M + INNER - 200, 8.5, { font: kit.bold, width: 196 });
    }
    kit.y = Math.min(kit.y, y0 - h);
    const note = values[flat.id]?.note;
    if (note && flat.field.type === "choice") text(kit, `Note: ${note}`, M + 16 + indent, 8, { color: danger, width: INNER - 30 });
    kit.page.drawLine({ start: { x: M, y: kit.y + 1 }, end: { x: PAGE_W - M, y: kit.y + 1 }, thickness: 0.4, color: line });
    kit.y -= 2;
  }
}

function hazards(kit: Kit, templateId: string, section: SectionDef, values: Record<string, FieldValue>) {
  const cols = { hazard: M + 4, present: M + 178, before: M + 220, controls: M + 268, after: PAGE_W - M - 40 };
  const head = () => {
    kit.page.drawRectangle({ x: M, y: kit.y - 14, width: INNER, height: 14, color: soft });
    for (const [key, label] of [["hazard", "Hazard"], ["present", "Present"], ["before", "Before"], ["controls", "Controls"], ["after", "After"]] as const) {
      kit.page.drawText(label, { x: cols[key], y: kit.y - 10, size: 7.5, font: kit.bold, color: muted });
    }
    kit.y -= 18;
  };
  head();
  const rows = section.fields.filter((f) => f.id.endsWith(".present"));
  for (const row of rows) {
    const key = row.id.replace(/\.present$/, "");
    const present = v(values, row.id);
    const yes = present === "Yes";
    const controls = yes ? [v(values, `${key}.controls`), values[`${key}.controls`]?.note].filter(Boolean).join("; ") : "-";
    const h = Math.max(measure(kit.font, row.label, 8, 168), measure(kit.font, controls, 7.5, cols.after - cols.controls - 8), 12) + 5;
    if (kit.y - h < 52) {
      ensure(kit, h + 40);
      head();
    }
    const y0 = kit.y;
    text(kit, row.label, cols.hazard, 8, { width: 168 });
    kit.page.drawText(present || "-", { x: cols.present, y: y0 - 8, size: 8, font: kit.bold, color: yes ? danger : present ? ok : muted });
    const before = yes ? v(values, `${key}.before`) : "-";
    const after = yes ? v(values, `${key}.after`) : "-";
    kit.page.drawText(before || "-", { x: cols.before, y: y0 - 8, size: 8, font: kit.bold, color: answerColor(before) });
    kit.page.drawText(after || "-", { x: cols.after, y: y0 - 8, size: 8, font: kit.bold, color: answerColor(after) });
    const yAfterLabel = kit.y;
    kit.y = y0;
    text(kit, controls, cols.controls, 7.5, { width: cols.after - cols.controls - 8, color: yes ? ink : muted });
    kit.y = Math.min(kit.y, yAfterLabel, y0 - h);
    kit.page.drawLine({ start: { x: M, y: kit.y + 2 }, end: { x: PAGE_W - M, y: kit.y + 2 }, thickness: 0.4, color: line });
  }
}

async function declaration(kit: Kit, section: SectionDef, values: Record<string, FieldValue>) {
  if (section.summary) {
    ensure(kit, 30);
    text(kit, section.summary, M + 4, 8.5, { width: INNER - 8 });
    kit.y -= 6;
  }
  const people: [string, string, string, string, string][] = [["signName", "signLicence", "signSaa", "signature", "signedAt"]];
  for (const n of [2, 3]) if (v(values, `worker${n}Name`)) people.push([`worker${n}Name`, `worker${n}Licence`, `worker${n}Saa`, `worker${n}Signature`, "signedAt"]);
  for (const [nameId, licId, saaId, sigId, dateId] of people) {
    ensure(kit, 96);
    const y0 = kit.y;
    kit.page.drawRectangle({ x: M, y: y0 - 84, width: 200, height: 84, borderColor: line, borderWidth: 0.8, color: paper });
    const sig = await embedData(kit.doc, v(values, sigId));
    if (sig) fitImage(kit, sig, M + 6, y0 - 4, 188, 76);
    const rows: [string, string][] = [
      ["Name", v(values, nameId)],
      ["Licence", v(values, licId)],
      ["SAA accred.", v(values, saaId)],
      ["Date", v(values, dateId).replace("T", "  ").replace(/^(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1")],
      ["Signature", sig ? "Signed on device" : "Not signed"],
    ];
    let y = y0 - 14;
    for (const [label, value] of rows) {
      kit.page.drawText(label, { x: M + 220, y, size: 8, font: kit.font, color: muted });
      kit.page.drawText(pdfSafe(value || "-"), { x: M + 280, y, size: 9, font: kit.bold, color: ink });
      y -= 14;
    }
    kit.y = y0 - 96;
  }
}

async function photos(kit: Kit, section: SectionDef, values: Record<string, FieldValue>) {
  const items = section.fields.filter((f) => values[f.id]?.photoDataUrl);
  if (!items.length) return;
  sectionBar(kit, section.title.replace(" (optional)", ""));
  const w = (INNER - 12) / 2;
  for (let i = 0; i < items.length; i += 2) {
    ensure(kit, 190);
    const y0 = kit.y;
    for (let j = 0; j < 2 && i + j < items.length; j++) {
      const f = items[i + j];
      const img = await embedData(kit.doc, values[f.id]?.photoDataUrl);
      const x = M + j * (w + 12);
      kit.page.drawRectangle({ x, y: y0 - 160, width: w, height: 160, color: soft });
      if (img) fitImage(kit, img, x, y0, w, 160);
      kit.page.drawText(pdfSafe(v(values, f.id) || f.label).slice(0, 60), { x, y: y0 - 172, size: 8, font: kit.font, color: muted });
    }
    kit.y = y0 - 184;
  }
}

/** Take 5 style PDF for any form with pdf: "take5" (layout from each section's layout hint). */
export async function renderTake5(input: Input): Promise<Uint8Array> {
  const form = getForm(input.templateId);
  if (!form?.template.form) throw new Error("Not a form template.");
  const meta = form.template.form;
  const values = input.values;
  const kit = await startKit();
  const headerMeta: [string, string][] = [];
  if (input.jobNumber) headerMeta.push(["ServiceM8 job", `#${input.jobNumber}`]);
  for (const id of meta.headerFields || []) {
    const field = form.sections.flatMap((s) => s.fields).find((f) => f.id === id);
    if (field) headerMeta.push([field.label.replace(/ \/ work order number$/, ""), v(values, id)]);
  }
  const lead = v(values, "techName") || v(values, "signName");
  const leadLic = v(values, "techName") ? v(values, "techLicence") : v(values, "signLicence");
  const leadSaa = v(values, "techName") ? v(values, "techSaa") : v(values, "signSaa");
  header(kit, meta.title, meta.subtitle, headerMeta, lead ? `Electrician: ${staffLine({ name: lead, licence: leadLic, saa: leadSaa })}` : "");
  kit.onPage = (k) => {
    k.page.drawRectangle({ x: 0, y: PAGE_H - 30, width: PAGE_W, height: 30, color: ink });
    k.page.drawRectangle({ x: 0, y: PAGE_H - 33, width: PAGE_W, height: 3, color: sun });
    k.page.drawText(pdfSafe(`${meta.title}  |  Job #${input.jobNumber}`), { x: M, y: PAGE_H - 20, size: 9, font: k.bold, color: paper });
    k.y = PAGE_H - 44;
  };
  for (const section of sectionsFor(input.templateId)) {
    if (section.showIf && !fieldVisible(section, values)) continue;
    if (section.fields.every((f) => f.photoEvidence)) {
      await photos(kit, section, values);
      continue;
    }
    sectionBar(kit, section.title);
    if (section.layout === "hazards") hazards(kit, input.templateId, section, values);
    else if (section.layout === "declaration") await declaration(kit, section, values);
    else if (section.layout === "details") details(kit, section, values);
    else checks(kit, input.templateId, section, values);
    if (section.fields.some((f) => f.id === "proceed")) {
      const yes = v(values, "proceed") === "Yes";
      ensure(kit, 34);
      kit.y -= 6;
      kit.page.drawRectangle({ x: M, y: kit.y - 24, width: INNER, height: 24, color: yes ? ok : danger });
      const label = pdfSafe(yes ? meta.proceedBanner || "SAFE TO PROCEED" : "NOT SAFE TO PROCEED: work stopped and reported");
      kit.page.drawText(label, { x: M + (INNER - kit.bold.widthOfTextAtSize(label, 11)) / 2, y: kit.y - 16, size: 11, font: kit.bold, color: paper });
      kit.y -= 30;
      if (!yes && values.proceed?.note) text(kit, `Reason: ${values.proceed.note}`, M + 4, 8.5, { color: danger });
    }
  }
  footers(
    kit,
    `Job #${input.jobNumber} | ${v(values, "loc8Job") ? `${v(values, "loc8Job")} | WO ${v(values, "worksOrder")} | ` : ""}${input.address.replace(/\s*\n\s*/g, ", ")}`,
    `${meta.code} | ${APP_NAME} | Generated ${perthStamp(input.when || new Date())}`,
  );
  return kit.doc.save();
}
