import { assetsBinding, sheetsBucket } from "./env";

const memory = new Map<string, { bytes: Uint8Array; contentType: string }>();

/** Public files (logo, sample nameplates) from the Workers assets binding, or disk in tests. */
export async function loadPublicFile(publicPath: string): Promise<Uint8Array> {
  const path = publicPath.startsWith("/") ? publicPath : `/${publicPath}`;
  const assets = assetsBinding();
  if (assets) {
    const res = await assets.fetch(new Request(new URL(path, "https://assets.local")));
    if (!res.ok) throw new Error(`Asset ${path} was not found (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  }
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return new Uint8Array(await readFile(join(process.cwd(), "public", path.slice(1))));
}

/**
 * Mock-mode certificates and notes. Live saves go to ServiceM8 and are not stored here.
 * On Workers this is the SHEETS R2 bucket. Tests fall back to .data/uploads.
 */
export async function putSheetObject(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const bucket = sheetsBucket();
  if (bucket) {
    await bucket.put(key, bytes, { httpMetadata: { contentType } });
    return;
  }
  try {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), ".data", "uploads");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, key), bytes);
  } catch {
    memory.set(key, { bytes, contentType });
  }
}

export async function getSheetObject(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const bucket = sheetsBucket();
  if (bucket) {
    const object = await bucket.get(key);
    if (!object) return null;
    return {
      bytes: new Uint8Array(await object.arrayBuffer()),
      contentType: object.httpMetadata?.contentType || "application/octet-stream",
    };
  }
  const remembered = memory.get(key);
  if (remembered) return remembered;
  try {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const bytes = new Uint8Array(await readFile(join(process.cwd(), ".data", "uploads", key)));
    const contentType = key.endsWith(".pdf") ? "application/pdf" : "application/json";
    return { bytes, contentType };
  } catch {
    return null;
  }
}
