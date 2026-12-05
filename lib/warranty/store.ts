import { env as workerEnv } from "cloudflare:workers";
import { ValidationError } from "@/lib/timesheets/types";
import type { WarrantyCore } from "./core";

type Stub = { call(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; message: string; issues: Record<string, string> }> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Stub };

let local: WarrantyCore | null = null;

/** Tests (and only tests) run the claim store in-process. */
export function useLocalWarranty(core: WarrantyCore | null): void {
  local = core;
}

type Methods = { [K in keyof WarrantyCore]: WarrantyCore[K] extends (...a: infer A) => infer R ? (...a: A) => R : never };

/** Call the claim store (same Durable Object as timesheets): `await wc("get", id)`. */
export async function wc<K extends keyof Methods>(method: K, ...args: Parameters<Methods[K]>): Promise<ReturnType<Methods[K]>> {
  if (local) return (local[method] as (...a: unknown[]) => ReturnType<Methods[K]>).apply(local, args);
  const ns = (workerEnv as { TIMESHEETS?: Namespace } | undefined)?.TIMESHEETS;
  if (!ns) throw Object.assign(new Error("Claim storage is not set up (TIMESHEETS Durable Object binding missing)."), { status: 503 });
  const res = await ns.get(ns.idFromName("main")).call(`warranty.${String(method)}`, args);
  if (!res.ok) {
    if (res.message === "Claim not found.") throw Object.assign(new Error("Claim not found."), { status: 404 });
    throw new ValidationError(res.issues);
  }
  return res.value as ReturnType<Methods[K]>;
}
