import { assertSession } from "./auth";

export async function withSession(request: Request, fn: () => Promise<Response>): Promise<Response> {
  try {
    assertSession(request);
    return await fn();
  } catch (error) {
    const status = (error as { status?: number }).status || 500;
    const message = error instanceof Error ? error.message : "Request failed.";
    if (status >= 500) console.error(error);
    const safe = status >= 500 && !message.startsWith("ServiceM8") ? "Something went wrong." : message;
    return Response.json({ error: safe }, { status: status >= 400 ? status : 500 });
  }
}
