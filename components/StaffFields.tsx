"use client";

import { saveProfile, useStaff } from "@/lib/client/staff";
import type { FieldDef, FieldValue } from "@/lib/sheets/types";
import { OTHER_STAFF, pickedOption, staffLine, staffPatch } from "@/lib/staff";

type Patch = Record<string, FieldValue>;

export function StaffPicker({
  field,
  id,
  value,
  allValues,
  onSet,
}: {
  field: FieldDef;
  id: string;
  value: FieldValue;
  allValues: Record<string, FieldValue | undefined>;
  onSet: (patch: Patch) => void;
}) {
  const roster = useStaff();
  const option = pickedOption(value, roster);
  const inputId = `input-${id}`;
  return (
    <div className="mt-3 space-y-2">
      <select
        id={inputId}
        data-testid={`staff-${id}`}
        className="w-full tap text-lg border-2 border-ink px-3 bg-white font-bold"
        value={option}
        onChange={(e) => {
          const pick = e.target.value;
          const person = pick === "" ? null : pick === OTHER_STAFF ? OTHER_STAFF : roster.find((p) => p.id === pick) || null;
          onSet(staffPatch(field, id, person, allValues));
          if (field.staff?.remember && person && person !== OTHER_STAFF) saveProfile(person);
        }}
      >
        <option value="">{field.required ? "Choose electrician" : "None"}</option>
        {roster.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <option value={OTHER_STAFF}>Other (type details)</option>
      </select>
      {option === OTHER_STAFF && (
        <input
          data-testid={`staff-name-${id}`}
          className="w-full text-lg border-2 border-ink px-3 py-3 bg-white"
          placeholder="Name (subcontractor)"
          value={value.value}
          onChange={(e) => {
            onSet({ [id]: { ...value, value: e.target.value, staffId: OTHER_STAFF, confirmed: true } });
            if (field.staff?.remember) {
              const prefix = id.slice(0, id.length - field.id.length);
              const at = (key?: string) => (key ? allValues[`${prefix}${key}`]?.value || "" : "");
              saveProfile({ id: OTHER_STAFF, name: e.target.value, licence: at(field.staff.licence), saa: at(field.staff.saa) });
            }
          }}
        />
      )}
      {!roster.length && <p className="text-sm text-muted">Staff list not loaded yet. Connect once to download it, or choose Other.</p>}
    </div>
  );
}

/** Tick several electricians; typed lines cover anyone else. */
export function StaffMultiPicker({ field, id, value, onChange }: { field: FieldDef; id: string; value: FieldValue; onChange: (next: FieldValue) => void }) {
  const roster = useStaff();
  const picked = (value.staffId || "").split(",").filter(Boolean);
  const write = (ids: string[], others: string) => {
    const lines = [
      ...roster.filter((p) => ids.includes(p.id)).map(staffLine),
      ...others.split("\n").map((l) => l.trim()).filter(Boolean),
    ];
    onChange({ ...value, staffId: ids.join(","), note: others, value: lines.join("\n"), confirmed: true });
  };
  return (
    <div className="mt-3 space-y-2" role="group" aria-label={field.label} data-testid={`staff-multi-${id}`}>
      {roster.map((p) => {
        const on = picked.includes(p.id);
        return (
          <label key={p.id} className="flex items-start gap-3 bg-white border-2 border-line p-2">
            <input
              type="checkbox"
              className="mt-1 h-6 w-6 shrink-0"
              checked={on}
              data-testid={`staff-multi-${id}-${p.id}`}
              onChange={() => write(on ? picked.filter((x) => x !== p.id) : [...picked, p.id], value.note || "")}
            />
            <span>
              <span className="font-bold">{p.name}</span>
              <span className="block text-sm text-muted">
                Licence {p.licence || "-"} | SAA {p.saa || "-"}
              </span>
            </span>
          </label>
        );
      })}
      <label className="block text-sm font-bold">Other (type details), one per line</label>
      <textarea
        className="w-full min-h-20 border-2 border-ink px-3 py-3 bg-white"
        placeholder="Name, licence EW…, SAA S…"
        value={value.note || ""}
        onChange={(e) => write(picked, e.target.value)}
      />
    </div>
  );
}
