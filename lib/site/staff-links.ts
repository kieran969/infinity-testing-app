import { accounts, OFFICE } from "@/lib/accounts";
import { serviceMode } from "@/lib/mode";
import { sm8 } from "@/lib/servicem8/client";

/**
 * Read-only check: does each app account's sm8Uuid point at the right ServiceM8 staff member (by name / email)?
 * "My jobs" depends on this link, so a wrong link shows someone else's schedule and a missing one shows nothing.
 */
export type LinkStatus = "ok" | "ok-short-name" | "no-link" | "shared-account" | "not-found" | "inactive" | "name-differs" | "matches-someone-else";
export type StaffLink = { id: string; role: string; status: LinkStatus; note: string };
type Sm8Staff = { uuid: string; first?: string; last?: string; email?: string; active?: string | number };

const norm = (s: unknown) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
const localPart = (e: unknown) => norm(String(e || "").split("@")[0]);

function sameName(name: string, s: Sm8Staff): "exact" | "short" | "" {
  const parts = name.trim().split(/\s+/);
  const first = norm(parts[0]);
  const last = norm(parts.slice(-1)[0]);
  const sf = norm(s.first);
  const sl = norm(s.last);
  if (norm(`${s.first}${s.last}`) === norm(name) || (sf === first && (sl === last || parts.length === 1))) return "exact";
  // short form of the first name (e.g. a nickname that is a prefix), same last name
  if (sl && sl === last && sf && (sf.startsWith(first.slice(0, 3)) || first.startsWith(sf.slice(0, 3)))) return "short";
  // email local part like "first.last" or "firstl"
  const lp = localPart(s.email);
  if (lp && (lp === first + last || lp === first + last[0] || lp === first[0] + last)) return "short";
  return "";
}

export function checkLinks(list: { id: string; name: string; role: string; sm8Uuid: string }[], staff: Sm8Staff[]): StaffLink[] {
  return list.map((a) => {
    if (a.id === OFFICE.id) return { id: a.id, role: a.role, status: "shared-account", note: "Shared office PIN: no personal schedule by design." };
    if (!a.sm8Uuid) return { id: a.id, role: a.role, status: "no-link", note: "No ServiceM8 staff link: My jobs shows the 'ask the office' message." };
    const s = staff.find((x) => x.uuid === a.sm8Uuid);
    if (!s) return { id: a.id, role: a.role, status: "not-found", note: "Link points to no ServiceM8 staff member." };
    if (String(s.active ?? "1") !== "1") return { id: a.id, role: a.role, status: "inactive", note: "Linked ServiceM8 staff member is inactive." };
    const m = sameName(a.name, s);
    if (m === "exact") return { id: a.id, role: a.role, status: "ok", note: "Name matches." };
    if (m === "short") return { id: a.id, role: a.role, status: "ok-short-name", note: "Same last name / email, short form of the first name." };
    const other = staff.some((x) => x.uuid !== s.uuid && String(x.active ?? "1") === "1" && sameName(a.name, x) === "exact");
    return other
      ? { id: a.id, role: a.role, status: "matches-someone-else", note: "Name matches a DIFFERENT ServiceM8 staff member: fix the link." }
      : { id: a.id, role: a.role, status: "name-differs", note: "Linked ServiceM8 name differs: check it." };
  });
}

export async function staffLinks(): Promise<{ links: StaffLink[]; sm8ActiveStaff: number; byRole: Record<string, number> }> {
  const list = [...accounts(), OFFICE];
  let staff: Sm8Staff[] = [];
  if (serviceMode() === "mock") staff = list.filter((a) => a.sm8Uuid).map((a) => ({ uuid: a.sm8Uuid, first: a.name.split(" ")[0], last: a.name.split(" ").slice(1).join(" "), active: 1 }));
  else {
    const res = await sm8("staff.json");
    if (!res.ok) throw new Error(`ServiceM8 staff list failed (${res.status}).`);
    staff = (await res.json()) as Sm8Staff[];
  }
  const links = checkLinks(list, staff);
  const byRole: Record<string, number> = {};
  for (const l of links) byRole[`${l.role}: ${l.status}`] = (byRole[`${l.role}: ${l.status}`] || 0) + 1;
  return { links, sm8ActiveStaff: staff.filter((x) => String(x.active ?? "1") === "1").length, byRole };
}
