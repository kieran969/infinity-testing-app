import { accounts } from "@/lib/accounts";
import { withAdmin } from "@/lib/http";
import { maskMobile } from "@/lib/pins/sync";
import { ts } from "@/lib/timesheets/store";

const MAX_AGE_MS = 180 * 24 * 3600 * 1000;

/** Staff & PINs: who is signed in on a phone, who has reminders on, last check-in. No PINs here. */
export async function GET(request: Request) {
  return withAdmin(request, async () => {
    const list = accounts();
    const status = await ts("staffStatus", list.map((a) => a.id));
    const now = Date.now();
    const staff = list.map((a) => {
      const s = status.find((x) => x.staffId === a.id)!;
      const signedIn = !!s.lastLogin && (!s.pinChangedAt || s.lastLogin > s.pinChangedAt) && now - Date.parse(s.lastLogin) < MAX_AGE_MS;
      return { id: a.id, name: a.name, role: a.role, timesheet: a.timesheet, mobile: maskMobile(a.mobile), hasMobile: !!a.mobile, signedIn, lastSeen: s.lastSeen, remindersOn: s.devices > 0, devices: s.devices, lastCheckIn: s.lastCheckIn, pinChangedAt: s.pinChangedAt };
    });
    const ts7 = staff.filter((s) => s.timesheet);
    return Response.json({ staff, remindersOn: ts7.filter((s) => s.remindersOn).length, timesheetStaff: ts7.length, signedIn: ts7.filter((s) => s.signedIn).length }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
