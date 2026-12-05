import { env as workerEnv } from "cloudflare:workers";
import type { TimesheetCore } from "./core";
import { ValidationError } from "./types";

type Stub = { call(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; message: string; issues: Record<string, string> }> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Stub };

let local: TimesheetCore | null = null;

/** Tests (and only tests) run the store in-process. */
export function useLocalStore(core: TimesheetCore | null): void {
  local = core;
}

type Methods = { [K in keyof TimesheetCore]: TimesheetCore[K] extends (...a: infer A) => infer R ? (...a: A) => R : never };

/** Call the timesheet store: `await ts("entry", staffId, day)`. */
export async function ts<K extends keyof Methods>(method: K, ...args: Parameters<Methods[K]>): Promise<ReturnType<Methods[K]>> {
  if (local) return (local[method] as (...a: unknown[]) => ReturnType<Methods[K]>).apply(local, args);
  const ns = (workerEnv as { TIMESHEETS?: Namespace } | undefined)?.TIMESHEETS;
  if (!ns) throw Object.assign(new Error("Timesheet storage is not set up (TIMESHEETS Durable Object binding missing)."), { status: 503 });
  const res = await ns.get(ns.idFromName("main")).call(method, args);
  if (!res.ok) throw new ValidationError(res.issues);
  return res.value as ReturnType<Methods[K]>;
}
