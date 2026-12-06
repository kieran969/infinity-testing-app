import { env as workerEnv } from "cloudflare:workers";
import { ValidationError } from "@/lib/timesheets/types";
import type { SiteCore } from "./core";

type Stub = { call(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; message: string; issues: Record<string, string> }> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Stub };

let local: SiteCore | null = null;

/** Tests (and only tests) run the site store in-process. */
export function useLocalSite(core: SiteCore | null): void {
  local = core;
}

type Methods = { [K in keyof SiteCore]: SiteCore[K] extends (...a: infer A) => infer R ? (...a: A) => R : never };

/** Call the on-site store (same Durable Object as timesheets): `await site("listVarItems")`. */
export async function site<K extends keyof Methods>(method: K, ...args: Parameters<Methods[K]>): Promise<ReturnType<Methods[K]>> {
  if (local) return (local[method] as (...a: unknown[]) => ReturnType<Methods[K]>).apply(local, args);
  const ns = (workerEnv as { TIMESHEETS?: Namespace } | undefined)?.TIMESHEETS;
  if (!ns) throw Object.assign(new Error("Storage is not set up (TIMESHEETS Durable Object binding missing)."), { status: 503 });
  const res = await ns.get(ns.idFromName("main")).call(`site.${String(method)}`, args);
  if (!res.ok) {
    if (/ not found\.$/.test(res.message)) throw Object.assign(new Error(res.message), { status: 404 });
    throw new ValidationError(res.issues);
  }
  return res.value as ReturnType<Methods[K]>;
}
