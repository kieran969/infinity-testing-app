/**
 * Worker entry: the vinext app plus the timesheet Durable Object and the reminder cron.
 * Crons are UTC. Perth is UTC+8 all year: 23:00 UTC Sun–Thu = 7:00 Mon–Fri, 10:00 UTC Mon–Fri = 18:00 Mon–Fri,
 * 00:00–09:00 UTC Mon–Fri = hourly 8:00–17:00 (restock reminders; 14:00 also runs the read-only ServiceM8 usage pull).
 * "15 * * * *" only runs the forgotten check-out pushes (tech tools).
 * Restock reminders run on every tick and decide themselves (office window/interval). The weekly stock count push
 * (off by default) fires on whichever of 7:00 / 14:00 / 18:00 the office picked. Timesheet reminders only at 7:00 / 18:00.
 */
import app from "vinext/server/fetch-handler";
import { refreshPinOverrides } from "../lib/accounts";
import { runReminders } from "../lib/timesheets/flow";
import { PERTH_OFFSET_MS } from "../lib/timesheets/time";
import { runMorningPickList, runRestockReminders, runStockReminder, syncUsage } from "../lib/stock/flow";
import { runCheckoutReminders } from "../lib/tech/flow";

export { TimesheetStore } from "../lib/timesheets/do";

type Ctx = { waitUntil(p: Promise<unknown>): void };
type Controller = { scheduledTime: number; cron: string };

export default {
  async fetch(request: Request, env: unknown, ctx: Ctx) {
    // PIN resets live in the Durable Object; load them (cached 30 s) before any session check.
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/_next/static/") && !/\.(png|svg|ico|webmanifest|js|css|woff2?)$/.test(path)) await refreshPinOverrides();
    return (app as { fetch(r: Request, e: unknown, c: Ctx): Promise<Response> }).fetch(request, env, ctx);
  },
  async scheduled(controller: Controller, _env: unknown, ctx: Ctx) {
    // :15 every hour: "still checked in?" pushes until the tech checks out (never auto-closes; quiet 22:00-06:00 Perth).
    if (controller.cron === "15 * * * *") {
      ctx.waitUntil(runCheckoutReminders(new Date(controller.scheduledTime)).then((r) => console.log(JSON.stringify({ checkoutReminders: r })), (e) => console.error("checkout reminders failed", e)));
      return;
    }
    const perthHour = new Date(controller.scheduledTime + PERTH_OFFSET_MS).getUTCHours();
    const at = new Date(controller.scheduledTime);
    const stock = runStockReminder(at, { perthHour }).then(
      (r) => console.log(JSON.stringify({ stockReminder: r.day, skipped: r.skipped, sent: r.sent.length })),
      (e) => console.error("stock reminder failed", e),
    );
    ctx.waitUntil(runRestockReminders(at).then((r) => console.log(JSON.stringify({ restock: r.pushes.length, skipped: r.skipped }))));
    if (perthHour !== 7 && perthHour !== 18) {
      ctx.waitUntil(stock);
      if (perthHour === 14) ctx.waitUntil(syncUsage(at).then((r) => console.log(JSON.stringify({ stockUsage: r.added, skipped: r.skipped }))));
      return;
    }
    const kind = perthHour < 12 ? "in" : "out";
    ctx.waitUntil(stock);
    if (kind === "in") ctx.waitUntil(runMorningPickList(at).then((r) => console.log(JSON.stringify({ pickList: r.lines, skipped: r.skipped })), (e) => console.error("pick list failed", e)));
    ctx.waitUntil(
      runReminders(kind, at).then(
        (r) => console.log(JSON.stringify({ reminders: r.kind, day: r.day, skipped: r.skipped, sent: r.sent.length })),
        (e) => console.error("reminders failed", e),
      ),
    );
  },
};
