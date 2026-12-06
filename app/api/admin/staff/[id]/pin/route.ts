import { accounts, hashPin, newPin, refreshPinOverrides } from "@/lib/accounts";
import { pinMatches } from "@/lib/auth";
import { withAdmin } from "@/lib/http";
import { toE164Au } from "@/lib/sms/ghl";
import { encryptForSync, pinSmsText } from "@/lib/pins/sync";
import { ts } from "@/lib/timesheets/store";
import { ValidationError } from "@/lib/timesheets/types";

/**
 * Reset a person's PIN: new random 6-digit PIN, stored hashed (Durable Object), old phone logged out.
 * The plain PIN is returned once to the admin's screen and otherwise only kept encrypted for the box's private file.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return withAdmin(request, async (session) => {
    const { id } = await ctx.params;
    await refreshPinOverrides(true);
    const account = accounts().find((a) => a.id === id);
    if (!account) throw new ValidationError({ staff: "No such staff member." });
    // Optional: a PIN the person chose (6 digits). Must not match anyone else's PIN or the shared office PIN.
    const body = (await request.json().catch(() => ({}))) as { pin?: unknown };
    const chosen = typeof body.pin === "string" ? body.pin.replace(/\D/g, "") : "";
    if (body.pin !== undefined && !/^\d{6}$/.test(chosen)) throw new ValidationError({ pin: "A chosen PIN must be exactly 6 digits." });
    if (chosen) {
      const h = hashPin(chosen);
      if (pinMatches(chosen) || accounts().some((a) => a.id !== account.id && a.pinHash === h)) {
        return Response.json({ error: "That PIN is already in use. Choose another one." }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
      }
    }
    const pin = chosen || newPin();
    const at = new Date().toISOString();
    const cipher = await encryptForSync({ staffId: account.id, name: account.name, pin, at });
    await ts("setPinOverride", account.id, hashPin(pin), cipher, `${session.name} (${session.staffId})`);
    await refreshPinOverrides(true);
    const mobile = account.mobile ? toE164Au(account.mobile) : "";
    return Response.json(
      // A chosen PIN is never echoed back.
      chosen
        ? { ok: true, id: account.id, name: account.name, chosen: true, mobile, synced: !!cipher }
        : { ok: true, id: account.id, name: account.name, pin, mobile, sms: pinSmsText(pin), synced: !!cipher },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}
