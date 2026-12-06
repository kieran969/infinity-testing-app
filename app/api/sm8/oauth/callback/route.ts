import { sessionFrom } from "@/lib/auth";
import { finishConnect } from "@/lib/tech/oauth";

/** ServiceM8 sends the office user back here with ?code&state. Needs the same office session that started it; the code never reaches the page. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (q: string) => Response.redirect(`${url.origin}/admin/tech?${q}`, 302);
  const session = sessionFrom(request.headers.get("cookie"));
  if (!session || session.role !== "admin") return back("oauth=signin");
  try {
    const problem = await finishConnect(session.staffId, session.name, url.searchParams);
    return problem ? back(`oauth=error&why=${encodeURIComponent(problem.slice(0, 200))}`) : back("oauth=ok");
  } catch (error) {
    console.error("sm8 oauth callback", (error as Error).message);
    return back("oauth=error&why=" + encodeURIComponent("Could not finish connecting. Try again."));
  }
}
