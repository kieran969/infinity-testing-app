import { withAdmin } from "@/lib/http";
import { testClaimValues } from "@/lib/warranty/test-claim";
import { submitWarrantyClaim } from "@/lib/warranty/flow";

/** Office only: a TEST claim with fake data and no job. Goes through the webhook and the bot API, never to ServiceM8. */
export async function POST(request: Request) {
  return withAdmin(request, async (session) => {
    const n = String(Math.floor(Math.random() * 9000) + 1000);
    const job = { uuid: `test-job-${n}`, jobNumber: `TEST-${n}`, address: "1 Test Street, Testville WA 6999", companyName: "TEST: Sample Customer" };
    const r = await submitWarrantyClaim(job, testClaimValues(job.jobNumber), [], `office:${session.name}`, new Date(), { test: true });
    return Response.json({ ok: true, claimId: r.record.id, jobNumber: job.jobNumber, status: r.record.status }, { status: 201 });
  });
}
