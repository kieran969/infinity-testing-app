import { DurableObject } from "cloudflare:workers";
import { TimesheetCore, type SqlLike, type SqlVal } from "./core";
import { ValidationError } from "./types";

type SqlStorage = {
  exec(q: string, ...p: SqlVal[]): { toArray(): Record<string, SqlVal>[]; rowsWritten: number };
};

/** One SQLite-backed Durable Object ("main") holds timesheets, leave, audit, push subscriptions and the login throttle. */
export class TimesheetStore extends DurableObject {
  private core: TimesheetCore;

  constructor(ctx: DurableObjectStateLike, env: unknown) {
    super(ctx as never, env as never);
    const sql = (ctx as DurableObjectStateLike).storage.sql as SqlStorage;
    const adapter: SqlLike = {
      all: (q, ...p) => sql.exec(q, ...p).toArray(),
      run: (q, ...p) => {
        const cursor = sql.exec(q, ...p);
        cursor.toArray();
        return { changes: cursor.rowsWritten };
      },
    };
    this.core = new TimesheetCore(adapter);
  }

  /** RPC entry. Validation errors come back as data (RPC does not keep custom error fields). */
  async call(method: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; message: string; issues: Record<string, string> }> {
    const fn = (this.core as unknown as Record<string, unknown>)[method];
    if (typeof fn !== "function" || method.startsWith("_") || method === "constructor") return { ok: false, message: "Unknown method.", issues: { method: "Unknown method." } };
    try {
      return { ok: true, value: (fn as (...a: unknown[]) => unknown).apply(this.core, args) };
    } catch (error) {
      if (error instanceof ValidationError) return { ok: false, message: error.message, issues: error.issues };
      throw error;
    }
  }
}

type DurableObjectStateLike = { storage: { sql: unknown } };
