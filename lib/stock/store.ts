import { env as workerEnv } from "cloudflare:workers";
import { ValidationError } from "@/lib/timesheets/types";
import type { StockCore } from "./core";

type Stub = { call(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; message: string; issues: Record<string, string> }> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Stub };

let local: StockCore | null = null;

/** Tests (and only tests) run the stock store in-process. */
export function useLocalStock(core: StockCore | null): void {
  local = core;
}

type Methods = { [K in keyof StockCore]: StockCore[K] extends (...a: infer A) => infer R ? (...a: A) => R : never };

/** Call the stock store (same Durable Object as timesheets): `await st("listLocations")`. */
export async function st<K extends keyof Methods>(method: K, ...args: Parameters<Methods[K]>): Promise<ReturnType<Methods[K]>> {
  if (local) return (local[method] as (...a: unknown[]) => ReturnType<Methods[K]>).apply(local, args);
  const ns = (workerEnv as { TIMESHEETS?: Namespace } | undefined)?.TIMESHEETS;
  if (!ns) throw Object.assign(new Error("Stock storage is not set up (TIMESHEETS Durable Object binding missing)."), { status: 503 });
  const res = await ns.get(ns.idFromName("main")).call(`stock.${String(method)}`, args);
  if (!res.ok) {
    if (/ not found\.$/.test(res.message)) throw Object.assign(new Error(res.message), { status: 404 });
    throw new ValidationError(res.issues);
  }
  return res.value as ReturnType<Methods[K]>;
}
