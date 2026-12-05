import { readEnv } from "@/lib/env";
import { serviceMode } from "@/lib/mode";

/**
 * SMS fallback through HighLevel (LeadConnector) from the business number. OFF unless SMS_FALLBACK=on.
 * Needs: GHL_API_KEY (Private Integration token with contacts.write + conversations/message.write),
 * GHL_LOCATION_ID, and optionally GHL_FROM_NUMBER (the business number, E.164) when the location has several.
 * Calls: POST /contacts/upsert (find or create the staff member as a contact), then POST /conversations/messages {type:"SMS"}.
 */
const BASE = "https://services.leadconnectorhq.com";

export function smsConfigured(): boolean {
  return readEnv("SMS_FALLBACK") === "on" && !!readEnv("GHL_API_KEY") && !!readEnv("GHL_LOCATION_ID");
}

export function smsStatus(): { enabled: boolean; flag: string; missing: string[] } {
  const missing = ["GHL_API_KEY", "GHL_LOCATION_ID"].filter((k) => !readEnv(k));
  return { enabled: smsConfigured(), flag: readEnv("SMS_FALLBACK") || "off", missing };
}

/** "0412 345 678" → "+61412345678". */
export function toE164Au(raw: string): string {
  const d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d;
  if (d.startsWith("61")) return `+${d}`;
  if (d.startsWith("0")) return `+61${d.slice(1)}`;
  return d ? `+61${d}` : "";
}

export type SmsResult = { status: "off" | "mock" | "sent" | "failed"; detail?: string; request?: unknown };

export async function sendSms(to: { name: string; mobile: string }, message: string): Promise<SmsResult> {
  const phone = toE164Au(to.mobile);
  const [firstName, ...rest] = to.name.split(" ");
  const request = {
    upsert: { method: "POST", url: `${BASE}/contacts/upsert`, body: { locationId: "<GHL_LOCATION_ID>", firstName, lastName: rest.join(" "), phone: "<staff mobile>", tags: ["infinity-staff"] } },
    message: { method: "POST", url: `${BASE}/conversations/messages`, body: { type: "SMS", contactId: "<from upsert>", message, ...(readEnv("GHL_FROM_NUMBER") ? { fromNumber: "<GHL_FROM_NUMBER>" } : {}) } },
  };
  if (!smsConfigured()) return { status: "off", request };
  if (!phone) return { status: "failed", detail: "No mobile number." };
  if (serviceMode() === "mock") return { status: "mock", request };
  const auth = { Authorization: `Bearer ${readEnv("GHL_API_KEY")}`, Accept: "application/json", "Content-Type": "application/json" };
  const up = await fetch(`${BASE}/contacts/upsert`, {
    method: "POST",
    headers: { ...auth, Version: "2021-07-28" },
    body: JSON.stringify({ locationId: readEnv("GHL_LOCATION_ID"), firstName, lastName: rest.join(" "), phone, tags: ["infinity-staff"] }),
  });
  if (!up.ok) return { status: "failed", detail: `GHL contact upsert ${up.status}` };
  const contactId = ((await up.json()) as { contact?: { id?: string } }).contact?.id;
  if (!contactId) return { status: "failed", detail: "GHL returned no contact id." };
  const res = await fetch(`${BASE}/conversations/messages`, {
    method: "POST",
    headers: { ...auth, Version: "2021-04-15" },
    body: JSON.stringify({ type: "SMS", contactId, message, ...(readEnv("GHL_FROM_NUMBER") ? { fromNumber: readEnv("GHL_FROM_NUMBER") } : {}) }),
  });
  return res.ok ? { status: "sent" } : { status: "failed", detail: `GHL message ${res.status}` };
}
