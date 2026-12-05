/**
 * NMI, meter number and retailer reference from a ServiceM8 job description.
 * Real Infinity jobs write them as "NMI: 80012345678" (10 character NMI + AEMO check digit),
 * "NMI - 8002…", "Meter No: 0512345678", "Meter Number: …", "Meter - …", and leave a label empty
 * ("NMI:" then the next line is another field), so values are only read from the same line.
 */

export type SiteId = { value: string; excerpt: string };

const SAME_LINE_GAP = "[^\\S\\n]*";

function lineAt(text: string, index: number): string {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? undefined : end).trim();
}

/** AEMO NMI check digit (NMI Procedure, Appendix 1): Luhn-style over the ASCII codes of the 10 characters. */
export function nmiCheckDigit(nmi10: string): number {
  let sum = 0;
  let double = true;
  for (let i = nmi10.length - 1; i >= 0; i--) {
    let v = nmi10.toUpperCase().charCodeAt(i);
    if (double) v *= 2;
    double = !double;
    while (v > 0) {
      sum += v % 10;
      v = Math.floor(v / 10);
    }
  }
  return (10 - (sum % 10)) % 10;
}

export function normaliseNmi(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-–.]/g, "");
}

/** Red-flag message for an NMI, or null when it looks right. Accepts 10 characters, or 11 with the check digit. */
export function nmiProblem(raw: string): string | null {
  const v = normaliseNmi(raw);
  if (!v || v === "NA") return null;
  if (!/^[0-9A-Z]{10,11}$/.test(v)) return "NMI should be 10 characters (11 with the check digit), letters and numbers only.";
  if (!/^800[12]/.test(v)) return "WA (Western Power) NMIs start 8001 or 8002. Check the NMI on the meter or bill.";
  if (v.length === 11 && Number(v[10]) !== nmiCheckDigit(v.slice(0, 10))) {
    return `NMI check digit does not match (expected ${nmiCheckDigit(v.slice(0, 10))}). Check for a typo.`;
  }
  return null;
}

/** Red-flag message for a meter number, or null. WA meters are usually 10 digits; letters are allowed. */
export function meterProblem(raw: string): string | null {
  const v = raw.trim().toUpperCase().replace(/\s/g, "");
  if (!v || v === "NA") return null;
  if (!/^[0-9A-Z\-]{5,14}$/.test(v)) return "Meter number should be 5 to 14 letters or numbers (WA meters are usually 10 digits).";
  if (!/\d{4,}/.test(v)) return "Meter number should contain the digits from the meter face.";
  return null;
}

export function parseNmi(text: string): SiteId | undefined {
  const re = new RegExp(`\\bN\\.?M\\.?I\\.?(?:\\s*(?:no\\.?|number))?${SAME_LINE_GAP}[:;#\\-–?·\\u00a0]*${SAME_LINE_GAP}([0-9A-Z](?:[0-9A-Z]|[ \\-](?=[0-9A-Z])){9,13})`, "i");
  const m = text.match(re);
  if (!m) return undefined;
  const value = normaliseNmi(m[1]);
  // 12+ characters is kept so the form can flag it red rather than silently dropping a typo.
  if (!/^\d/.test(value) || value.length < 10 || value.length > 12) return undefined;
  return { value, excerpt: lineAt(text, m.index ?? 0) };
}

export function parseMeter(text: string): SiteId | undefined {
  const re = new RegExp(`\\bmeter${SAME_LINE_GAP}(?:no\\.?|number|num|#)?${SAME_LINE_GAP}[:#\\-–.]*${SAME_LINE_GAP}([0-9][0-9A-Z\\-]{4,13}|[A-Z]{1,4}[0-9]{4,12})\\b`, "gi");
  for (const m of text.matchAll(re)) {
    const value = m[1].toUpperCase();
    if (!/\d{4,}/.test(value)) continue;
    return { value, excerpt: lineAt(text, m.index ?? 0) };
  }
  return undefined;
}

/** "RRN: 123456789012" (retailer / customer reference number) when the description has one. */
export function parseRetailerRef(text: string): SiteId | undefined {
  const m = text.match(new RegExp(`\\bRRN${SAME_LINE_GAP}[:#\\-–]?${SAME_LINE_GAP}(\\d{6,15})\\b`, "i"));
  return m ? { value: m[1], excerpt: lineAt(text, m.index ?? 0) } : undefined;
}

export function parseSiteIds(description: string): { nmi?: SiteId; meterNumber?: SiteId; retailerRef?: SiteId } {
  const text = description || "";
  return { nmi: parseNmi(text), meterNumber: parseMeter(text), retailerRef: parseRetailerRef(text) };
}
