import { readEnv } from "./env";
import { serviceMode } from "./mode";
import { exampleRoster, parseRoster, type StaffMember } from "./staff";

export type RosterSource = "env" | "example" | "missing" | "invalid";

/**
 * The electrician roster from the STAFF_ROSTER Worker secret.
 * Unset: the fake example list in mock mode, and an empty list on a live ServiceM8 account (pickers fall back to Other).
 */
export function getRoster(): { staff: StaffMember[]; source: RosterSource } {
  const raw = readEnv("STAFF_ROSTER");
  if (!raw) return serviceMode() === "mock" ? { staff: exampleRoster, source: "example" } : { staff: [], source: "missing" };
  const staff = parseRoster(raw);
  return staff.length ? { staff, source: "env" } : { staff: [], source: "invalid" };
}
