import { degrees, rgb } from "pdf-lib";
import { company } from "@/config/company";
import { pnState } from "@/config/forms/noc-esc";
import { buildEnoticePack, type EnoticePack } from "@/lib/forms/enotice";
import type { FieldValue } from "@/lib/sheets/types";
import {
  amber, APP_NAME, danger, embedData, ensure, fitImage, fitLabel, footers, INNER, ink, line, M, measure, muted, PAGE_H, PAGE_W, paper, pdfSafe,
  perthStamp, sectionBar, soft, startKit, sun, text, type Kit,
} from "./kit";

type Input = { jobNumber: string; address: string; clientName: string; values: Record<string, FieldValue>; when?: Date };

const REGISTERED_NAME = "Infinity Electrical & Solar Pty Ltd";

function v(values: Record<string, FieldValue>, id: string): string {
  const raw = (values[id]?.value || "").trim();
  return raw === "na" ? "Not available" : raw;
}

function header(kit: Kit, title: string, subtitle: string, meta: [string, string][]) {
  const top = PAGE_H;
  kit.page.drawRectangle({ x: 0, y: top - 92, width: PAGE_W, height: 92, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 98, width: PAGE_W, height: 6, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 80, width: 64, height: 66 });
  const tx = M + (kit.logo ? 76 : 0);
  const room = PAGE_W - M - 170 - 10 - tx;
  const fit = (t: string, size: number) => {
    let s = size;
    while (s > 6 && kit.bold.widthOfTextAtSize(pdfSafe(t), s) > room) s -= 0.25;
    return s;
  };
  kit.page.drawText(pdfSafe(title), { x: tx, y: top - 36, size: fit(title, 17), font: kit.bold, color: paper });
  kit.page.drawText(pdfSafe(subtitle), { x: tx, y: top - 54, size: fit(subtitle, 9.5), font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe(`${REGISTERED_NAME} | ${company.contractorLicence}`), { x: tx, y: top - 68, size: 8, font: kit.font, color: paper });
  const bx = PAGE_W - M - 170;
  kit.page.drawRectangle({ x: bx, y: top - 84, width: 170, height: 72, color: paper });
  let y = top - 26;
  for (const [label, value] of meta.slice(0, 4)) {
    kit.page.drawText(pdfSafe(label), { x: bx + 8, y, size: 7, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value || "-").slice(0, 24), { x: bx + 70, y, size: 9, font: kit.bold, color: ink });
    y -= 16;
  }
  kit.y = top - 110;
}

function banner(kit: Kit, lines: string[], color = danger) {
  const body = lines.slice(1).join(" ");
  const h = 22 + (body ? measure(kit.font, body, 8.5, INNER - 20) : 0);
  ensure(kit, h + 8);
  kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color, opacity: 0.1, borderColor: color, borderWidth: 1.2 });
  const y0 = kit.y;
  kit.y -= 6;
  text(kit, lines[0], M + 10, 10, { font: kit.bold, color });
  if (body) text(kit, body, M + 10, 8.5, { width: INNER - 20 });
  kit.y = y0 - h - 8;
}

function watermark(kit: Kit, label: string) {
  for (const p of kit.doc.getPages()) {
    const size = 64;
    const w = kit.bold.widthOfTextAtSize(label, size);
    p.drawText(label, {
      x: PAGE_W / 2 - (w / 2) * Math.cos(Math.PI / 4) + 20,
      y: PAGE_H / 2 - (w / 2) * Math.sin(Math.PI / 4),
      size,
      font: kit.bold,
      color: rgb(0.72, 0.13, 0.13),
      opacity: 0.12,
      rotate: degrees(45),
    });
  }
}

/** Two-column label/value rows. */
function rows(kit: Kit, items: [string, string][], labelW = 150) {
  for (const [label, value] of items) {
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

const dash = (...parts: string[]) => parts.filter(Boolean).join(" | ");

/**
 * Electrical Safety Certificate, DRAFT for lodgement. Laid out like the eNotice ESC (Regulation 52B) so the
 * nominee can check it, but r.52B(4D) requires the certificate itself to be prepared through eNotice.
 */
export async function renderEscDraft(input: Input): Promise<Uint8Array> {
  const { values } = input;
  const when = input.when || new Date();
  const kit = await startKit();
  const meta: [string, string][] = [
    ["Job", input.jobNumber],
    ["E number", v(values, "nocNumber") || v(values, "pnNumber") || "Not lodged"],
    ["Meter no.", v(values, "meterNumber")],
    ["Prepared", perthStamp(when)],
  ];
  header(kit, "ELECTRICAL SAFETY CERTIFICATE", "DRAFT FOR LODGEMENT VIA eNOTICE | REGULATION 52B", meta);
  kit.onPage = (k) => {
    k.page.drawText(pdfSafe(`ESC DRAFT | Job ${input.jobNumber} | NOT LODGED`), { x: M, y: PAGE_H - 30, size: 8, font: k.bold, color: danger });
    k.y = PAGE_H - 46;
  };
  banner(kit, [
    "DRAFT - NOT A VALID SAFETY CERTIFICATE UNTIL LODGED IN eNOTICE",
    "Electricity (Licensing) Regulations 1991 r.52B(4D): the certificate must be prepared through the Building and Energy eNotice portal. Lodge it in eNotice (after the Notice of Completion, same E number), then give the eNotice copy to the customer within 28 days of completion. Do not give this draft to the customer as the certificate.",
  ]);

  sectionBar(kit, "Installation");
  const newInstall = v(values, "energisedBefore") === "No";
  const address = [
    dash(v(values, "lotNumber") && `Lot ${v(values, "lotNumber")}`, v(values, "unitNumber") && `Unit ${v(values, "unitNumber")}`),
    [v(values, "streetNumber"), v(values, "streetName")].filter(Boolean).join(" "),
    [v(values, "suburb"), "WA", v(values, "postcode")].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  rows(kit, [
    ["Owner/occupier", dash(v(values, "ownerName"), v(values, "ownerPhone"), v(values, "ownerEmail"))],
    ["Builder/client", dash(v(values, "builderName"), v(values, "builderPhone"), v(values, "builderEmail"))],
    ["Installation address", address || input.address.replace(/\s*\n\s*/g, ", ")],
    ["GPS location", v(values, "gpsLocation")],
    ["Type of work", newInstall ? "New Installation" : "Alteration/Addition"],
    ["Meter no.", v(values, "meterNumber")],
    ["NMI (record only)", v(values, "nmi")],
    ["Date of completion", v(values, "completedDate")],
    ["Related Notice of Completion", v(values, "nocNumber") || (v(values, "pnNumber") ? `${v(values, "pnNumber")} (to be lodged)` : "Not yet lodged")],
  ]);

  sectionBar(kit, "Details of work completed");
  rows(kit, [
    ["Work description", v(values, "workDescription")],
    ["Comments", v(values, "comments")],
  ]);
  if (v(values, "generators") === "Yes") {
    rows(kit, [
      ["Generators / energy sources", dash(v(values, "genTypes"), v(values, "genPvKw") && `PV ${v(values, "genPvKw")} kW`, v(values, "genBatteryKwh") && `Battery ${v(values, "genBatteryKwh")} kWh`)],
      ["Inverters", v(values, "inverters").replace(/\s*\n\s*/g, "; ")],
      ["Total inverter capacity", v(values, "inverterCapacity") && `${v(values, "inverterCapacity")} kW`],
      ["Batteries", v(values, "batteries").replace(/\s*\n\s*/g, "; ")],
    ]);
  }

  sectionBar(kit, "RCD protection and defects");
  rows(
    kit,
    [
      ["All socket-outlet and lighting final subcircuits protected by at least two RCDs?", v(values, "rcdTwo") || "Not answered"],
      ...(v(values, "rcdTwo") === "No" ? ([["Circuits not protected", v(values, "rcdNotProtected")]] as [string, string][]) : []),
      ["Defects observed (alterations and additions only)", v(values, "defects") || "None recorded"],
    ],
    230,
  );

  sectionBar(kit, "Certification by authorised electrician (to be given in eNotice)");
  ensure(kit, 40);
  text(
    kit,
    "In eNotice the electrician certifies that the electrical installing work described has been checked and tested, is safe to be connected to the electricity supply and complies with the Electricity (Licensing) Regulations 1991. This draft records who tested the work; it does not certify it.",
    M + 4,
    8.5,
    { width: INNER - 8 },
  );
  kit.y -= 4;
  rows(kit, [
    ["Electrician", v(values, "ewName")],
    ["Electrical licence no.", v(values, "ewLicence")],
    ["Date tested", v(values, "dateTested")],
    ["Contractor licence", company.contractorLicence],
    ["Business name", REGISTERED_NAME],
    ["Business address", company.address],
    ["Business contact", dash(company.phone, company.email)],
  ]);

  ensure(kit, 100);
  kit.y -= 6;
  const y0 = kit.y;
  kit.page.drawRectangle({ x: M, y: y0 - 84, width: 200, height: 84, borderColor: line, borderWidth: 0.8, color: paper });
  const sig = await embedData(kit.doc, v(values, "signature"));
  if (sig) fitImage(kit, sig, M + 6, y0 - 4, 188, 76);
  let y = y0 - 14;
  for (const [label, value] of [
    ["Prepared by", v(values, "signName")],
    ["Licence", v(values, "signLicence")],
    ["Date", v(values, "signedAt").replace("T", "  ").replace(/^(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1")],
    ["Status", "DRAFT - NOT LODGED"],
  ] as [string, string][]) {
    kit.page.drawText(label, { x: M + 220, y, size: 8, font: kit.font, color: muted });
    kit.page.drawText(pdfSafe(value || "-"), { x: M + 290, y, size: 9, font: kit.bold, color: label === "Status" ? danger : ink });
    y -= 14;
  }
  kit.y = y0 - 96;
  text(
    kit,
    "Signed above = prepared from the job and test records. Under r.52B(4)(f) and (5) the lodged certificate is signed by the electrical contractor or an electrician authorised in writing, through eNotice.",
    M + 4,
    7.5,
    { color: muted, width: INNER - 8 },
  );

  watermark(kit, "DRAFT - NOT LODGED");
  footers(kit, `${APP_NAME} | ESC draft for eNotice lodgement | Job ${input.jobNumber}`, `Prepared ${perthStamp(when)} AWST`);
  return kit.doc.save();
}

/** eNotice lodgement pack: every screen and field, in portal order, with the values to type. */
export async function renderLodgementPack(input: Input, pack: EnoticePack = buildEnoticePack(input)): Promise<Uint8Array> {
  const when = input.when || new Date();
  const kit = await startKit();
  header(kit, "eNOTICE LODGEMENT PACK", "NOTICE OF COMPLETION + SAFETY CERTIFICATE | NOT LODGED", [
    ["Job", input.jobNumber],
    ["PN number", pnState(input.values.pnStatus?.value) === "none" ? "Not required" : v(input.values, "pnNumber") || "Lodge first"],
    ["Meter no.", v(input.values, "meterNumber")],
    ["Prepared", perthStamp(when)],
  ]);
  kit.onPage = (k) => {
    k.page.drawText(pdfSafe(`eNotice lodgement pack | Job ${input.jobNumber} | NOT LODGED`), { x: M, y: PAGE_H - 30, size: 8, font: k.bold, color: ink });
    k.y = PAGE_H - 46;
  };
  banner(
    kit,
    [
      pnState(input.values.pnStatus?.value) === "new"
        ? "NOT LODGED. Start with the Preliminary Notice (A), then the NOC (B) and ESC (C) under its E number."
        : "NOT LODGED. Type these into eNotice, check every screen, then lodge.",
      "Lodge order: Preliminary Notice (before work starts), Notice of Completion (within 3 working days of completion, r.52), Electrical Safety Certificate (within 28 days, r.52B). Only the contractor's Nominee, logged in with their own EW licence, can lodge the NOC; the ESC can be lodged by the Nominee or an EW with authority. eNotice emails the NOC to the network operator and the ESC to the customer if their email is entered.",
    ],
    amber,
  );
  if (pack.warnings.length) {
    banner(kit, ["Check before lodging", ...pack.warnings.map((w) => `- ${w}`)], danger);
  }
  if (pack.nmi) {
    rows(kit, [["NMI (not asked by eNotice)", `${pack.nmi.value}${pack.nmi.problem ? `  - ${pack.nmi.problem}` : "  - format and check digit OK"}`]], 170);
  }

  let flow = "";
  for (const screen of pack.screens) {
    if (screen.flow !== flow) {
      flow = screen.flow;
      ensure(kit, 70);
      kit.y -= 8;
      text(kit, `${flow === "Preliminary Notice" ? "A" : flow === "Notice of Completion" ? "B" : "C"}. ${flow.toUpperCase()}`, M, 12, { font: kit.bold });
    }
    sectionBar(kit, `${screen.step}. ${screen.screen}${screen.guidePage ? `  (guide p.${screen.guidePage})` : ""}`);
    if (screen.note) {
      ensure(kit, 20);
      text(kit, screen.note, M + 4, 8, { color: muted, width: INNER - 8 });
      kit.y -= 2;
    }
    for (const f of screen.fields) {
      const value = f.applies ? f.value || (f.required ? "REQUIRED - EMPTY" : "(leave blank)") : "Not shown in eNotice for these answers";
      const labelW = 230;
      const h = Math.max(18, measure(kit.font, f.enoticeLabel, 7.5, labelW - 8) + 6, measure(kit.bold, value, 8.5, INNER - labelW - 8) + (f.source ? 14 : 6));
      ensure(kit, h + 2);
      const y0 = kit.y;
      if (!f.applies) kit.page.drawRectangle({ x: M, y: y0 - h + 2, width: INNER, height: h - 2, color: soft });
      kit.y -= 3;
      text(kit, `${f.enoticeLabel.replace(/\s*\*\s*$/, "")}${f.required ? " *" : ""}`, M + 4, 7.5, { color: muted, width: labelW - 8, gap: 2 });
      kit.y = y0 - 3;
      text(kit, value, M + labelW, 8.5, { font: kit.bold, color: !f.applies ? muted : !f.value && f.required ? danger : ink, width: INNER - labelW - 6 });
      if (f.source && f.applies) text(kit, f.source, M + labelW, 6.5, { color: muted, width: INNER - labelW - 6 });
      kit.y = Math.min(kit.y, y0 - h);
      kit.page.drawLine({ start: { x: M, y: kit.y + 2 }, end: { x: PAGE_W - M, y: kit.y + 2 }, thickness: 0.4, color: line });
    }
    if (screen.action) {
      ensure(kit, 24);
      kit.y -= 4;
      const h = measure(kit.bold, screen.action, 8.5, INNER - 20) + 8;
      kit.page.drawRectangle({ x: M, y: kit.y - h, width: INNER, height: h, color: sun, opacity: 0.25 });
      kit.y -= 4;
      text(kit, screen.action, M + 10, 8.5, { font: kit.bold, width: INNER - 20 });
      kit.y -= 6;
    }
  }
  ensure(kit, 40);
  kit.y -= 6;
  text(kit, `Source: eNotice Guide (Electrical), Building and Energy WA, November 2025 - ${pack.guide}. Generator / inverter / battery screen fields taken from Infinity's lodged NOCs (not shown in the public guide).`, M + 4, 7.5, { color: muted, width: INNER - 8 });
  footers(kit, `${APP_NAME} | eNotice lodgement pack (NOT LODGED) | Job ${input.jobNumber}`, `Prepared ${perthStamp(when)} AWST`);
  return kit.doc.save();
}
