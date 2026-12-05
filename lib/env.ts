import { env as workerEnv } from "cloudflare:workers";

/** Worker secret/var first, then process.env for Vitest and local Node. */
export function readEnv(name: string): string | undefined {
  const fromWorker = (workerEnv as Record<string, unknown> | undefined)?.[name];
  if (typeof fromWorker === "string" && fromWorker.length > 0) return fromWorker;
  const fromProcess = process.env[name];
  if (typeof fromProcess === "string" && fromProcess.length > 0) return fromProcess;
  return undefined;
}

type R2Object = {
  arrayBuffer: () => Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
};

type R2Bucket = {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2Object | null>;
};

type AssetBinding = {
  fetch: (input: Request | string) => Promise<Response>;
};

export function sheetsBucket(): R2Bucket | null {
  const bucket = (workerEnv as { SHEETS?: R2Bucket } | undefined)?.SHEETS;
  return bucket ?? null;
}

export function assetsBinding(): AssetBinding | null {
  const assets = (workerEnv as { ASSETS?: AssetBinding } | undefined)?.ASSETS;
  return assets ?? null;
}
