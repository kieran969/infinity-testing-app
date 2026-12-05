import { readEnv } from "@/lib/env";

export type WebhookResult = { sent: boolean; status?: number; error?: string };

/**
 * New-claim webhook for the Warranty bot: POST {claim_id, job_number, brand} with Authorization: Bearer <WARRANTY_WEBHOOK_SECRET>.
 * Skipped silently when WARRANTY_WEBHOOK_URL or the secret is unset. Never throws; 5 s timeout.
 */
export async function claimWebhook(body: { claim_id: string; job_number: string; brand: string }, fetchImpl: typeof fetch = fetch): Promise<WebhookResult> {
  const url = readEnv("WARRANTY_WEBHOOK_URL");
  const secret = readEnv("WARRANTY_WEBHOOK_SECRET");
  if (!url || !secret || !/^https:\/\//.test(url)) return { sent: false };
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    return { sent: true, status: res.status };
  } catch (error) {
    return { sent: true, error: (error as Error).message.slice(0, 120) };
  }
}
