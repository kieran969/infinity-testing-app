import type { Session } from "@/lib/auth";
import { ValidationError } from "@/lib/timesheets/types";
import { addMaterials, addNote, checkIn, checkOut, completeJob, jobState, markOpened, myOpen, onMyWay, onMyWayPreview, phoneCatalogue, runCheckoutReminders } from "./flow";
import { disconnect, oauthStatus } from "./oauth";
import { mentionStaff } from "./sm8";
import { tech } from "./store";
import { TECH_FEATURES } from "./types";

type Body = Record<string, unknown>;

/** GET /api/tech?op=… for techs. Cached by the service worker so the job screen works offline. */
export async function techGet(s: Session, op: string, q: URLSearchParams): Promise<unknown> {
  switch (op) {
    case "state":
      return jobState(s, q.get("job") || "", q.get("actAs") || undefined);
    case "mine":
      return myOpen(s);
    case "catalogue":
      return { items: await phoneCatalogue() };
    case "staff":
      return { staff: (await mentionStaff()).map((m) => ({ name: m.name, handle: m.handle })) };
    default:
      throw new ValidationError({ op: "Unknown op." });
  }
}

/** POST /api/tech {op, clientId, jobUuid, …}. Every op is idempotent by clientId. */
export async function techPost(s: Session, op: string, b: Body): Promise<unknown> {
  switch (op) {
    case "checkin":
      return checkIn(s, b);
    case "checkout":
      return checkOut(s, b);
    case "opened":
      return markOpened(s, b);
    case "note":
      return addNote(s, b);
    case "materials":
      return addMaterials(s, b);
    case "complete":
      return completeJob(s, b);
    case "onmyway-preview":
      return onMyWayPreview(s, b);
    case "onmyway":
      // Never queued offline and never automatic: only a live, explicitly confirmed tap.
      return onMyWay(s, b);
    default:
      throw new ValidationError({ op: "Unknown op." });
  }
}

export async function techAdminGet(op: string, q: URLSearchParams, origin = ""): Promise<unknown> {
  switch (op) {
    case "sms-status":
      return oauthStatus(origin);
    case "overview":
      return { sms: await oauthStatus(origin).catch(() => null), settings: await tech("getSettings"), features: TECH_FEATURES, open: await tech("openCheckins"), log: await tech("listLog", { limit: Number(q.get("limit")) || 60, failedOnly: q.get("failed") === "1", jobUuid: q.get("job") || undefined }) };
    case "log":
      return { log: await tech("listLog", { limit: Number(q.get("limit")) || 200, failedOnly: q.get("failed") === "1", jobUuid: q.get("job") || undefined }) };
    default:
      throw new ValidationError({ op: "Unknown op." });
  }
}

export async function techAdminPost(op: string, b: Body): Promise<unknown> {
  switch (op) {
    case "settings":
      return { settings: await tech("saveSettings", b as never) };
    case "run-reminders":
      return runCheckoutReminders();
    case "sms-disconnect":
      await disconnect();
      return { ok: true };
    default:
      throw new ValidationError({ op: "Unknown op." });
  }
}
