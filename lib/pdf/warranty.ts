import { company } from "@/config/company";
import { auFromIso } from "@/lib/warranty/eligibility";
import type { WarrantyClaimV1 } from "@/lib/warranty/claim";
import {
  amber, APP_NAME, danger, embedData, ensure, fitImage, fitLabel, footers, INNER, ink, line, M, measure, muted, newPage, ok, PAGE_H, PAGE_W, paper, pdfSafe,
  perthStamp, sectionBar, soft, startKit, sun, text, type Kit,
} from "./kit";

/** Photo for the PDF: data URL (new photo) with its slot label. */
export type ClaimPdfPhoto = { label: string; caption?: string; dataUrl?: string };

const REGISTERED_NAME = "Infinity Electrical & Solar Pty Ltd";

function header(kit: Kit, claim: WarrantyClaimV1, when: Date) {
  const top = PAGE_H;
  kit.page.drawRectangle({ x: 0, y: top - 92, width: PAGE_W, height: 92, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 98, width: PAGE_W, height: 6, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 80, width: 64, height: 66 });
  const tx = M + (kit.logo ? 76 : 0);
  kit.page.drawText("WARRANTY CLAIM", { x: tx, y: top - 36, size: 17, font: kit.bold, color: paper });
  kit.page.drawText(pdfSafe(`${claim.equipment.brand || "Manufacturer"} ${claim.equipment.type.toLowerCase()} - technical report`).slice(0, 52), { x: tx, y: top - 54, size: 9.5, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(`${REGISTERED_NAME} | Contractor ${company.contractorLicence}`), { x: tx, y: top - 68, size: 8, font: kit.font, color: paper });
  kit.page.drawText(pdfSafe(`${company.phone} | ${company.email}`), { x: tx, y: top - 80, size: 7.5, font: kit.font, color: paper });
  const bx = PAGE_W - M - 170;
  kit.page.drawRectangle({ x: bx, y: top - 84, width: 170, height: 72, color: paper });
  let y = top - 26;
  for (const [label, value] of [
    ["Job", claim.job.number],
    ["Claim", claim.claimId.slice(0, 8).toUpperCase()],
    ["Serial", claim.equipment.serial],
    ["Prepared", perthStamp(when)],
  ]) {
    kit.page.drawText(label, { x: bx + 8, y, size: 7, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value || "-").slice(0, 22), { x: bx + 56, y, size: 9, font: kit.bold, color: ink });
    y -= 16;
  }
  kit.y = top - 110;
}

function rows(kit: Kit, items: [string, string][], labelW = 150) {
  for (const [label, value] of items) {
    if (value == null) continue;
    const shown = value || "-";
    const h = Math.max(17, measure(kit.bold, shown, 9, INNER - labelW - 10) + 6);
    ensure(kit, h + 2);
    const y0 = kit.y;
    fitLabel(kit, label, M + 4, y0 - 12, labelW - 8, 8);
    kit.y -= 3;
    text(kit, shown, M + labelW, 9, { font: kit.bold, width: INNER - labelW - 6 });
    kit.y = Math.min(kit.y, y0 - h);
    kit.page.drawLine({ start: { x: M, y: kit.y + 2 }, end: { x: PAGE_W - M, y: kit.y + 2 }, thickness: 0.4, color: line });
  }
}

function banner(kit: Kit, title: string, body: string, color = ok) {
  const h = 22 + (body ? measure(kit.font, body, 8.5, INNER - 20) : 0);
  ensure(kit, h + 8);
  kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color, opacity: 0.1, borderColor: color, borderWidth: 1.2 });
  const y0 = kit.y;
  kit.y -= 6;
  text(kit, title, M + 10, 10, { font: kit.bold, color });
  if (body) text(kit, body, M + 10, 8.5, { width: INNER - 20 });
  kit.y = y0 - h - 8;
}

function table(kit: Kit, head: string[], body: string[][], widths: number[]) {
  const draw = (cells: string[], bold: boolean, fill?: typeof soft) => {
    ensure(kit, 18);
    if (fill) kit.page.drawRectangle({ x: M, y: kit.y - 16, width: INNER, height: 16, color: fill });
    let x = M + 4;
    cells.forEach((c, i) => {
      kit.page.drawText(pdfSafe(c || "-").slice(0, 28), { x, y: kit.y - 11.5, size: 8.5, font: bold ? kit.bold : kit.font, color: ink });
      x += widths[i];
    });
    kit.y -= 16;
    kit.page.drawLine({ start: { x: M, y: kit.y }, end: { x: PAGE_W - M, y: kit.y }, thickness: 0.4, color: line });
  };
  ensure(kit, 16 * (Math.min(body.length, 3) + 1) + 4);
  draw(head, true, soft);
  for (const r of body) draw(r, false);
}

const ELIG_COLOR = { in_warranty: ok, expired: danger, unknown: amber, not_our_install: danger, external_fault: danger } as const;
const ELIG_TITLE = {
  in_warranty: "IN WARRANTY",
  expired: "WARRANTY EXPIRED",
  unknown: "WARRANTY TERM TO CONFIRM",
  not_our_install: "PROOF OF PURCHASE TO FOLLOW",
  external_fault: "EXTERNAL CAUSE SUSPECTED",
} as const;

/**
 * Claim PDF for the manufacturer: header (contractor, EW, SAA), customer/site, equipment, eligibility, fault,
 * troubleshooting, tests, photos (plate first). No internal notes, no prices.
 */
export async function renderWarrantyClaim(claim: WarrantyClaimV1, photos: ClaimPdfPhoto[], signature: string | undefined, when = new Date()): Promise<Uint8Array> {
  const kit = await startKit();
  header(kit, claim, when);
  kit.onPage = (k) => {
    k.page.drawText(pdfSafe(`WARRANTY CLAIM | Job ${claim.job.number} | ${claim.equipment.brand} ${claim.equipment.model} S/N ${claim.equipment.serial}`), { x: M, y: PAGE_H - 30, size: 8, font: k.bold, color: muted });
    k.y = PAGE_H - 46;
  };
  const e = claim.eligibilityDetail;
  const detail = [
    e.termNote,
    claim.installDate ? `Installed ${auFromIso(claim.installDate)}.` : "",
    e.expiresOn ? `Warranty to ${auFromIso(e.expiresOn)}.` : "",
    claim.fault.external === "Yes" ? "The attending electrician found signs of an external cause; see the fault section." : "",
  ].filter(Boolean).join(" ");
  // Client-facing: the "not our install" wording stays neutral, the internal "client-paid" line is left out.
  const title = claim.eligibility === "in_warranty" ? `IN WARRANTY: ${e.summary.replace(/^In warranty \(|\)$/g, "")}` : ELIG_TITLE[claim.eligibility];
  banner(kit, title, detail, ELIG_COLOR[claim.eligibility]);

  sectionBar(kit, "Customer and site");
  rows(kit, [
    ["Customer", claim.customer.name],
    ["Site address", claim.site],
    ["Installed by", claim.installer === "Infinity" ? `${REGISTERED_NAME}${claim.installJob ? ` (job ${claim.installJob})` : ""}` : claim.installer],
    ["Install / commissioning date", auFromIso(claim.installDate)],
    ["Fault started", auFromIso(claim.failureDate)],
    ["Attended", auFromIso(claim.attendanceDate)],
    ["Attending electrician", [claim.tech.name, claim.tech.ewLicence && `EW ${claim.tech.ewLicence}`, claim.tech.saa && `SAA ${claim.tech.saa}`].filter(Boolean).join(" | ")],
  ]);

  sectionBar(kit, "Equipment");
  const eq = claim.equipment;
  const tableRows: string[][] = [];
  if (eq.inverter.make || eq.inverter.serial) tableRows.push([eq.type === "Microinverter(s)" ? "Microinverter" : "Inverter", eq.inverter.make, eq.inverter.model, eq.inverter.serial]);
  if (eq.battery.make || eq.battery.serial) tableRows.push(["Battery", eq.battery.make, eq.battery.model, eq.battery.serial]);
  if (!["Inverter", "Battery", "Microinverter(s)"].includes(eq.type)) tableRows.push([eq.type, eq.make, eq.model, eq.serial]);
  if (claim.array.panelMake) tableRows.push(["PV modules", claim.array.panelMake, claim.array.panelModel, claim.array.panels ? `${claim.array.panels} panels` : ""]);
  table(kit, ["Item", "Make", "Model", "Serial"], tableRows, [100, 120, 150, 150]);
  kit.y -= 4;
  rows(kit, [
    ["Faulty item", `${eq.type}: ${[eq.make, eq.model].filter(Boolean).join(" ")}`],
    ["Rated power / phases", [eq.ratedKw && `${eq.ratedKw} kW`, eq.battery.kwh && eq.type === "Battery" ? `${eq.battery.kwh} kWh` : "", eq.phases && `${eq.phases}-phase`].filter(Boolean).join(" | ")],
    ["Firmware", eq.firmware],
    ["Monitoring", [eq.monitoring.platform, eq.monitoring.plant].filter(Boolean).join(" | ")],
    ["Registered with manufacturer", eq.registered],
    ["Strings / layout", [claim.array.strings && `${claim.array.strings} strings`, claim.array.layout].filter(Boolean).join(" | ")],
    ["Location", [eq.location, eq.covered, eq.clearance && `clearance ${eq.clearance}`].filter(Boolean).join(" | ")],
    ["Other equipment", eq.accessories.join(", ")],
  ]);

  sectionBar(kit, "Fault");
  rows(kit, [
    ["Description", claim.fault.description],
    ["Error code(s)", claim.fault.codes.join(", ")],
    ["Lead-up", claim.fault.leadUp],
    ["Manufacturer case ref", claim.fault.caseRef],
    ["External cause", [claim.fault.external, claim.fault.externalNote].filter(Boolean).join(": ")],
  ]);
  sectionBar(kit, "Troubleshooting done");
  rows(kit, [["Steps and result", claim.fault.troubleshooting]]);

  sectionBar(kit, "Test readings");
  const t = claim.tests;
  if (t.strings.length) {
    table(
      kit,
      ["String", "Voc (V)", "Isc (A)", "Polarity", "IR + (MOhm)", "IR - (MOhm)"],
      t.strings.map((s) => [String(s.n), s.vocV, s.iscA, s.polarity === "pass" ? "OK" : s.polarity === "fail" ? "FAIL" : s.polarity, s.irPosMohm, s.irNegMohm]),
      [60, 80, 80, 80, 110, 110],
    );
    kit.y -= 4;
  }
  rows(kit, [
    ["IR test voltage", t.irTestVoltage],
    ["AC voltage at inverter terminals", t.acTerminalV && `${t.acTerminalV} V`],
    ["N-E continuity at AC terminals", t.neContinuityOhm && `${t.neContinuityOhm} Ohm`],
    ["AC insulation resistance", t.acIrMohm && `${t.acIrMohm} MOhm`],
    ...(t.batteryDcV ? ([["Battery DC voltage", `${t.batteryDcV} V`]] as [string, string][]) : []),
    ...(t.meterTests ? ([["Meter tests", t.meterTests]] as [string, string][]) : []),
    ...(t.vdcStringsDisconnected ? ([["VDC, strings disconnected", `${t.vdcStringsDisconnected} V`]] as [string, string][]) : []),
  ]);

  sectionBar(kit, "Left on site");
  rows(kit, [
    ["Action", claim.outcome.action],
    ["Safe to leave", [claim.outcome.safeToLeave, claim.outcome.safeNote].filter(Boolean).join(": ")],
  ]);
  ensure(kit, 100);
  kit.y -= 6;
  const y0 = kit.y;
  kit.page.drawRectangle({ x: M, y: y0 - 84, width: 200, height: 84, borderColor: line, borderWidth: 0.8, color: paper });
  const sig = await embedData(kit.doc, signature);
  if (sig) fitImage(kit, sig, M + 6, y0 - 4, 188, 76);
  let y = y0 - 14;
  for (const [label, value] of [
    ["Electrician", claim.tech.name],
    ["EW licence", claim.tech.ewLicence],
    ["SAA", claim.tech.saa],
    ["Date", claim.outcome.signedAt.replace("T", "  ").replace(/^(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1")],
  ]) {
    kit.page.drawText(label, { x: M + 220, y, size: 8, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value || "-"), { x: M + 290, y, size: 9, font: kit.bold, color: ink });
    y -= 14;
  }
  kit.y = y0 - 96;

  // Photo pages, two per row, plate first.
  const usable = photos.filter((p) => p.dataUrl);
  if (usable.length) {
    newPage(kit);
    sectionBar(kit, "Photos");
    const w = (INNER - 12) / 2;
    const h = 250;
    for (let i = 0; i < usable.length; i += 2) {
      ensure(kit, h + 30);
      const top = kit.y;
      for (let j = 0; j < 2 && i + j < usable.length; j++) {
        const p = usable[i + j];
        const x = M + j * (w + 12);
        kit.page.drawRectangle({ x, y: top - h, width: w, height: h, color: soft });
        const img = await embedData(kit.doc, p.dataUrl);
        if (img) fitImage(kit, img, x + 4, top - 4, w - 8, h - 8);
        kit.page.drawText(pdfSafe(p.label).slice(0, 48), { x, y: top - h - 12, size: 8.5, font: kit.bold, color: ink });
        if (p.caption) kit.page.drawText(pdfSafe(p.caption).slice(0, 60), { x, y: top - h - 23, size: 7.5, font: kit.font, color: muted });
      }
      kit.y = top - h - 32;
    }
  }
  footers(kit, `${APP_NAME} | Warranty claim | Job ${claim.job.number} | ${REGISTERED_NAME} ${company.contractorLicence}`, `Prepared ${perthStamp(when)} AWST`);
  return kit.doc.save();
}
