import { accountById, admins, OFFICE } from "@/lib/accounts";
import { company } from "@/config/company";
import { readEnv } from "@/lib/env";
import { serviceMode } from "@/lib/mode";
import { sendSms } from "@/lib/sms/ghl";
import { ts } from "@/lib/timesheets/store";
import { sendPush, type Vapid } from "./webpush";

export type PushMessage = { title: string; body: string; url: string; tag?: string };

export function vapid(): Vapid | null {
  const publicKey = readEnv("VAPID_PUBLIC_KEY");
  const privateKey = readEnv("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: readEnv("VAPID_SUBJECT") || `mailto:${company.email}` };
}

/** "live" sends real pushes; "mock" (mock mode or PUSH_MODE=mock) only logs; "off" = no VAPID keys. */
export function pushMode(): "live" | "mock" | "off" {
  if (serviceMode() === "mock" || readEnv("PUSH_MODE") === "mock") return "mock";
  return vapid() ? "live" : "off";
}

export type NotifyResult = { staffId: string; channel: string; result: string };

/** Push to every device the person subscribed; SMS fallback (flagged off) when they have none. */
export async function notifyStaff(staffIds: string[], message: PushMessage, kind: string, opts: { smsFallback?: boolean } = {}): Promise<NotifyResult[]> {
  const out: NotifyResult[] = [];
  const subs = await ts("subsFor", staffIds);
  const mode = pushMode();
  const keys = vapid();
  for (const staffId of staffIds) {
    const mine = subs.filter((s) => s.staffId === staffId);
    if (mine.length && mode !== "off") {
      let sent = 0;
      for (const sub of mine) {
        let result = "mock (not sent)";
        if (mode === "live" && keys) {
          try {
            const r = await sendPush(sub, message, keys, { topic: message.tag });
            result = r.ok ? "sent" : `failed ${r.status}`;
            if (r.gone) await ts("deleteSub", sub.endpoint);
            if (r.ok) sent++;
          } catch (error) {
            result = `error ${(error as Error).message}`.slice(0, 80);
          }
        } else sent++;
        await ts("logNotification", staffId, kind, `push-${mode}`, result, `${message.body}${message.url ? ` -> ${message.url}` : ""}`);
      }
      out.push({ staffId, channel: `push-${mode}`, result: sent ? `${sent} device(s)` : "failed" });
      if (sent) continue;
    }
    const account = accountById(staffId);
    if (opts.smsFallback && account?.mobile) {
      const sms = await sendSms({ name: account.name, mobile: account.mobile }, `${message.body} ${message.url.startsWith("http") ? message.url : `${appOrigin()}${message.url}`}`);
      await ts("logNotification", staffId, kind, "sms", sms.status, `${message.body}${message.url ? ` -> ${message.url}` : ""}`);
      out.push({ staffId, channel: "sms", result: sms.status === "off" ? "no push device; SMS fallback is off" : sms.status });
    } else {
      await ts("logNotification", staffId, kind, "none", mine.length ? "push failed" : "no push device", `${message.body}${message.url ? ` -> ${message.url}` : ""}`);
      out.push({ staffId, channel: "none", result: mine.length ? "push failed" : "no push device" });
    }
  }
  return out;
}

export function adminIds(): string[] {
  return [...admins().map((a) => a.id), OFFICE.id];
}

export async function notifyAdmins(message: PushMessage, kind: string): Promise<NotifyResult[]> {
  return notifyStaff(adminIds(), message, kind);
}

export function appOrigin(): string {
  return readEnv("APP_ORIGIN") || "https://infinity-testing-app.kieran-88b.workers.dev";
}
