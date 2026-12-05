import { env as workerEnv } from "cloudflare:workers";
import { ValidationError } from "@/lib/timesheets/types";
import type { HandbookCore } from "./core";

type Stub = { call(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; message: string; issues: Record<string, string> }> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Stub };

let local: HandbookCore | null = null;

/** Tests (and only tests) run the handbook store in-process. */
export function useLocalHandbook(core: HandbookCore | null): void {
  local = core;
}

type Methods = { [K in keyof HandbookCore]: HandbookCore[K] extends (...a: infer A) => infer R ? (...a: A) => R : never };

/** Call the handbook store (same Durable Object as timesheets). */
export async function hb<K extends keyof Methods>(method: K, ...args: Parameters<Methods[K]>): Promise<ReturnType<Methods[K]>> {
  if (local) return (local[method] as (...a: unknown[]) => ReturnType<Methods[K]>).apply(local, args);
  const ns = (workerEnv as { TIMESHEETS?: Namespace } | undefined)?.TIMESHEETS;
  if (!ns) throw Object.assign(new Error("Handbook storage is not set up (TIMESHEETS Durable Object binding missing)."), { status: 503 });
  const res = await ns.get(ns.idFromName("main")).call(`handbook.${String(method)}`, args);
  if (!res.ok) {
    if (res.message === "Page not found.") throw Object.assign(new Error("Page not found."), { status: 404 });
    throw new ValidationError(res.issues);
  }
  return res.value as ReturnType<Methods[K]>;
}
