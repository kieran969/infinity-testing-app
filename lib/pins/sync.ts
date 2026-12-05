import { readEnv } from "@/lib/env";

/**
 * Encrypt a new PIN to the box's sync key (RSA-OAEP SHA-256, PIN_SYNC_PUBLIC_KEY = base64 SPKI) so the private
 * staff-pins.txt on the box can be updated by scripts/sync-staff-pins.mjs. The Worker can't decrypt it.
 */
export async function encryptForSync(payload: unknown): Promise<string | null> {
  const spki = readEnv("PIN_SYNC_PUBLIC_KEY");
  if (!spki) return null;
  const key = await crypto.subtle.importKey("spki", Buffer.from(spki, "base64"), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const ct = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, new TextEncoder().encode(JSON.stringify(payload)));
  return Buffer.from(ct).toString("base64");
}

export function appUrl(): string {
  return readEnv("APP_ORIGIN") || "https://infinity-testing-app.kieran-88b.workers.dev";
}

export function pinSmsText(pin: string): string {
  return `Your Infinity App PIN is ${pin} – open ${appUrl()}, add to Home Screen, sign in and tap Turn on reminders`;
}

export function maskMobile(m: string): string {
  const d = m.replace(/\D/g, "");
  return d.length >= 6 ? `${d.slice(0, 2)}xx xxx ${d.slice(-3)}` : "";
}
