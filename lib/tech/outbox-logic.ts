/**
 * Pure rules for the phone's tech outbox (tested in Node): what to send next and what a failure means.
 * Items for one job go strictly in order (check-in before photos/notes, complete last); different jobs don't block
 * each other. A failed check-in holds its job; any other failed item is skipped (and shown) so photos keep flowing. Nothing is ever dropped silently: permanent failures stay as "failed" until the tech retries or discards.
 */
export type OutboxKind = "checkin" | "checkout" | "photo" | "note" | "materials" | "complete";
export type OutboxState = "waiting" | "failed";

export type OutboxItem = {
  clientId: string;
  seq: number;
  kind: OutboxKind;
  jobUuid: string;
  jobNumber: string;
  label: string;
  at: string;
  body: Record<string, unknown>;
  /** Photo: the blob lives in the "blobs" store under the same clientId. */
  hasBlob?: boolean;
  contentType?: string;
  state: OutboxState;
  attempts: number;
  nextAt: number;
  error?: string;
};

/** Items to try now: per job, the first not-yet-done item, in sequence order; a failed item blocks its job. */
export function nextBatch(items: OutboxItem[], now: number): OutboxItem[] {
  const byJob = new Map<string, OutboxItem[]>();
  for (const i of [...items].sort((a, b) => a.seq - b.seq)) {
    const list = byJob.get(i.jobUuid) || [];
    list.push(i);
    byJob.set(i.jobUuid, list);
  }
  const out: OutboxItem[] = [];
  for (const list of byJob.values()) {
    for (const item of list) {
      // A failed check-in blocks the job (later check-out/photos depend on it); other failures are skipped and shown.
      if (item.state === "failed") {
        if (item.kind === "checkin") break;
        continue;
      }
      if (item.nextAt <= now) out.push(item);
      break;
    }
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/** Network errors, 401 (signed out), 408, 429 and 5xx are retried with backoff; other 4xx stop and show the error. */
export function isRetryable(status: number | null): boolean {
  if (status == null || status === 0) return true;
  return status === 401 || status === 408 || status === 429 || status >= 500;
}

const BACKOFF_S = [2, 10, 30, 120, 300, 900];
export function backoffMs(attempts: number): number {
  return BACKOFF_S[Math.min(BACKOFF_S.length - 1, Math.max(0, attempts - 1))] * 1000;
}

export function afterFailure(item: OutboxItem, status: number | null, error: string, now: number): OutboxItem {
  const attempts = item.attempts + 1;
  if (isRetryable(status)) return { ...item, attempts, nextAt: now + backoffMs(attempts), error };
  return { ...item, attempts, state: "failed", error };
}

export const newClientId = () => `t${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
