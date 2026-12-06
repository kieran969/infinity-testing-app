/** Australian mobile → E.164 (+614xxxxxxxx), or null. The app's dummy test phone is never a valid SMS target. */
export const BLOCKED_SMS_NUMBERS = new Set(["+61400000000"]);

export function auMobile(raw: unknown): string | null {
  const d = String(raw ?? "").replace(/[^0-9+]/g, "");
  let e164 = "";
  if (/^04\d{8}$/.test(d)) e164 = `+61${d.slice(1)}`;
  else if (/^614\d{8}$/.test(d)) e164 = `+${d}`;
  else if (/^\+614\d{8}$/.test(d)) e164 = d;
  else return null;
  return e164;
}

export function smsBlocked(e164: string | null): string {
  if (!e164) return "No Australian mobile on the job contact.";
  if (BLOCKED_SMS_NUMBERS.has(e164)) return "That's the app's dummy test number. It never gets SMS.";
  return "";
}

/** "+61491570156" → "0491 *** 156" for screens and logs. */
export const maskMobile = (e164: string) => `0${e164.slice(3, 6)} *** ${e164.slice(-3)}`;

/** ServiceM8 SMS doesn't take special characters: plain ASCII only. */
export const smsSafe = (s: string) =>
  s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/[^\x20-\x7E\n]/g, "").trim();

export const ETA_CHOICES = [10, 15, 20, 30, 45, 60] as const;

/**
 * On-my-way wording. Uses a ServiceM8 SMS template named like "On my way" / "En route" if the office adds one
 * (placeholders {job.contact_first}, {vendor.name}, {staff.first}, {staff.name}, {eta}); otherwise ServiceM8's standard wording.
 */
export function onMyWayText(o: { first: string; tech: string; vendor: string; eta: number; templates: { name: string; message: string }[] }): { text: string; template: string } {
  const t = o.templates.find((x) => /on.?my.?way|en.?route|omw/i.test(x.name));
  const techFirst = o.tech.split(" ")[0];
  const fill = (s: string) =>
    s
      .replace(/\{job\.contact_first\}/g, o.first || "there")
      .replace(/\{vendor\.name\}/g, o.vendor || "us")
      .replace(/\{staff\.first\}/g, techFirst)
      .replace(/\{staff\.name\}/g, o.tech)
      .replace(/\{eta\}/g, `${o.eta} minutes`);
  if (t) return { text: smsSafe(fill(t.message)), template: t.name };
  return { text: smsSafe(fill(`Hi {job.contact_first}, {staff.first} from {vendor.name} is on the way and should be with you in about {eta}.`)), template: "standard" };
}
