import { fitImage, footers, INNER, ink, M, muted, PAGE_H, PAGE_W, paper, pdfSafe, perthStamp, sectionBar, startKit, sun, text } from "./kit";

export type SignoffInput = { jobNumber: string; address: string; workDone: string; techName: string; customerName: string; signature: { mime: string; base64: string }; at: Date; photos: number };

/** Optional customer sign-off when a tech completes a job: what was done, who signed, Perth time. */
export async function renderSignoff(s: SignoffInput): Promise<Uint8Array> {
  const kit = await startKit();
  const top = PAGE_H;
  kit.page.drawRectangle({ x: 0, y: top - 96, width: PAGE_W, height: 96, color: ink });
  kit.page.drawRectangle({ x: 0, y: top - 101, width: PAGE_W, height: 5, color: sun });
  if (kit.logo) kit.page.drawImage(kit.logo, { x: M, y: top - 82, width: 60, height: 62 });
  const tx = M + (kit.logo ? 74 : 0);
  kit.page.drawText("JOB COMPLETION SIGN-OFF", { x: tx, y: top - 44, size: 18, font: kit.bold, color: paper });
  kit.page.drawText(pdfSafe(`Job ${s.jobNumber}`), { x: tx, y: top - 64, size: 13, font: kit.bold, color: sun });
  kit.page.drawText(pdfSafe("Infinity Electrical & Solar"), { x: tx, y: top - 80, size: 8, font: kit.font, color: paper });
  kit.y = top - 122;
  text(kit, "Site", M, 8, { color: muted });
  text(kit, s.address || "-", M, 11, { font: kit.bold });
  text(kit, `Completed by ${s.techName} on ${perthStamp(s.at)} (Perth)${s.photos ? `, ${s.photos} photo(s) on the job` : ""}`, M, 9, { color: muted });
  sectionBar(kit, "Work done");
  text(kit, s.workDone || "-", M, 10);
  sectionBar(kit, "Customer sign-off");
  text(kit, "I confirm the work above has been completed.", M, 9.5);
  kit.y -= 6;
  try {
    const bytes = Buffer.from(s.signature.base64, "base64");
    const img = s.signature.mime === "image/png" ? await kit.doc.embedPng(bytes) : await kit.doc.embedJpg(bytes);
    fitImage(kit, img, M, kit.y, Math.min(INNER, 280), 110);
    kit.y -= 118;
  } catch {
    text(kit, "(signature image could not be read)", M, 9, { color: muted });
  }
  text(kit, `Signed by: ${s.customerName}`, M, 10, { font: kit.bold });
  text(kit, `Signed on the installer's phone, ${perthStamp(s.at)} (Perth)`, M, 8.5, { color: muted });
  footers(kit, `Job ${s.jobNumber} completion sign-off`, "Infinity App");
  return kit.doc.save();
}
