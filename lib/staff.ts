import example from "@/config/staff.example.json";
import type { FieldDef, FieldValue } from "@/lib/sheets/types";

type Patch = Record<string, FieldValue>;

/** One Infinity electrician. The real list lives in the STAFF_ROSTER Worker secret, never in the repo. */
export type StaffMember = { id: string; name: string; licence: string; saa: string };

/** Picker value for a subcontractor whose details are typed by hand. */
export const OTHER_STAFF = "other";

const clean = (value: unknown) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "");
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Parse a roster: a JSON array (or { "staff": [...] }) of { name, licence, saa, id? }.
 * Licence and SAA numbers are uppercased with spaces removed. Bad entries are dropped.
 */
export function parseRoster(raw: unknown): StaffMember[] {
  let data = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return [];
    }
  }
  if (data && !Array.isArray(data) && typeof data === "object") data = (data as { staff?: unknown }).staff;
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: StaffMember[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = clean(row.name);
    if (!name) continue;
    let id = clean(row.id) || slug(name);
    if (id === OTHER_STAFF || seen.has(id)) id = `${id}-${out.length + 1}`;
    seen.add(id);
    const code = (value: unknown) => clean(value).toUpperCase().replace(/\s+/g, "");
    out.push({ id, name, licence: code(row.licence), saa: code(row.saa).replace(/^SAA/, "") });
  }
  return out;
}

export const exampleRoster: StaffMember[] = parseRoster(example);

/** "Name, licence EW…, SAA S…" for worker lists, notes and PDFs. */
export function staffLine(person: { name: string; licence?: string; saa?: string }): string {
  return [person.name, person.licence ? `licence ${person.licence}` : "", person.saa ? `SAA ${person.saa}` : ""].filter(Boolean).join(", ");
}

/** "EW123456 | SAA S1234567" style credential text. */
export function credentials(licence?: string, saa?: string): string {
  return [licence ? `Licence ${licence}` : "", saa ? `SAA ${saa}` : ""].filter(Boolean).join("  |  ");
}

/** Values to set when a roster person (or Other) is picked on a staff name field. */
export function staffPatch(field: FieldDef, id: string, person: StaffMember | "other" | null, current: Record<string, FieldValue | undefined> = {}): Patch {
  const link = field.staff || {};
  const prefix = id.slice(0, id.length - field.id.length);
  const linked = (key?: string) => (key ? `${prefix}${key}` : "");
  const out: Patch = {};
  const put = (key: string, value: string, staffId?: string) => {
    if (!key) return;
    out[key] = { ...(current[key] || {}), value, confirmed: true, staffId, source: undefined };
  };
  if (person === null) {
    put(id, "");
    put(linked(link.licence), "");
    put(linked(link.saa), "");
  } else if (person === OTHER_STAFF) {
    const wasRoster = current[id]?.staffId && current[id]?.staffId !== OTHER_STAFF;
    put(id, wasRoster ? "" : current[id]?.value || "", OTHER_STAFF);
    put(linked(link.licence), wasRoster ? "" : current[linked(link.licence)]?.value || "", OTHER_STAFF);
    put(linked(link.saa), wasRoster ? "" : current[linked(link.saa)]?.value || "", OTHER_STAFF);
  } else {
    put(id, person.name, person.id);
    put(linked(link.licence), person.licence, person.id);
    put(linked(link.saa), person.saa, person.id);
  }
  for (const key of Object.keys(out)) if (out[key].source === undefined) delete out[key].source;
  return out;
}

/** Which option the dropdown shows for a stored value: a roster id, "other", or "". */
export function pickedOption(value: FieldValue, roster: StaffMember[]): string {
  if (value.staffId === OTHER_STAFF) return OTHER_STAFF;
  const byId = roster.find((p) => p.id === value.staffId);
  if (byId) return byId.id;
  const byName = value.value ? roster.find((p) => p.name.toLowerCase() === value.value.trim().toLowerCase()) : undefined;
  if (byName) return byName.id;
  return value.value ? OTHER_STAFF : "";
}


/** Fill every empty "remember" staff field (lead electrician, sign-off) with one person. Used by the mock demo fill. */
export function fillStaffDefaults(fields: { id: string; field: FieldDef }[], values: Record<string, FieldValue>, person: StaffMember | undefined): Record<string, FieldValue> {
  if (!person) return values;
  let out = values;
  for (const flat of fields) {
    if (!flat.field.staff?.remember || out[flat.id]?.value?.trim()) continue;
    out = { ...out, ...staffPatch(flat.field, flat.id, person, out) };
  }
  return out;
}
