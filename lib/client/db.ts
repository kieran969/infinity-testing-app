const DB_NAME = "infinity-commissioning";
const STORE = "kv";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const req = db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function kvDel(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const req = db.transaction(STORE, "readwrite").objectStore(STORE).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export function draftKey(jobId: string): string {
  return `draft:${jobId}`;
}

export type QueueItem = {
  id: string;
  jobId: string;
  filename: string;
  body: unknown;
  createdAt: string;
};

export async function enqueueUpload(item: QueueItem): Promise<void> {
  const queue = (await kvGet<QueueItem[]>("upload-queue")) || [];
  queue.push(item);
  await kvSet("upload-queue", queue);
}

export async function readQueue(): Promise<QueueItem[]> {
  return (await kvGet<QueueItem[]>("upload-queue")) || [];
}

export async function writeQueue(items: QueueItem[]): Promise<void> {
  await kvSet("upload-queue", items);
}
