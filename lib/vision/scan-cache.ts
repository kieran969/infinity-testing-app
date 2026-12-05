/** Per-isolate cache so reopening a job does not re-run the AI. The phone also keeps its own copy. */
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX = 300;
const store = new Map<string, { at: number; value: unknown }>();

export function cacheGet<T>(key: string): T | undefined {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TTL_MS) {
    store.delete(key);
    return undefined;
  }
  return hit.value as T;
}

export function cacheSet(key: string, value: unknown): void {
  if (store.size >= MAX) {
    const oldest = store.keys().next().value;
    if (oldest) store.delete(oldest);
  }
  store.set(key, { at: Date.now(), value });
}

export function cacheClear(): void {
  store.clear();
}
