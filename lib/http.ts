import { assertAdmin, assertSession, type Session } from "./auth";
import { ValidationError } from "./timesheets/types";

export async function withSession(request: Request, fn: (session: Session) => Promise<Response>): Promise<Response> {
  return guarded(() => fn(assertSession(request)));
}

export async function withAdmin(request: Request, fn: (session: Session) => Promise<Response>): Promise<Response> {
  return guarded(() => fn(assertAdmin(request)));
}

export async function guarded(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ValidationError || (error as { issues?: unknown }).issues) {
      const e = error as ValidationError;
      return Response.json({ error: e.message, issues: e.issues }, { status: 422 });
    }
    const status = (error as { status?: number }).status || 500;
    const message = error instanceof Error ? error.message : "Request failed.";
    if (status >= 500) console.error(error);
    const safe = status >= 500 && !message.startsWith("ServiceM8") ? "Something went wrong." : message;
    return Response.json({ error: safe }, { status: status >= 400 ? status : 500 });
  }
}
