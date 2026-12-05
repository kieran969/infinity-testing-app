"use client";

import { useEffect, useRef, useState } from "react";
import { StaffMultiPicker, StaffPicker } from "@/components/StaffFields";
import { GUIDANCE_DISCLAIMER } from "@/config/theme";
import { fileToDataUrl } from "@/lib/client/photos";
import { fieldVisible, repeatFieldId } from "@/lib/sheets/load";
import { dynamicLimits, limitText } from "@/lib/sheets/derive";
import { fieldWarning, rangeWarning, siteIdProblem } from "@/lib/sheets/validate";
import type { FieldDef, FieldValue, Guidance, SectionDef } from "@/lib/sheets/types";

export function GuidancePanel({ guidance, forceOpen }: { guidance?: Guidance; forceOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  if (!guidance) return null;
  return (
    <div className="mt-2">
      <button
        type="button"
        className="tap inline-flex items-center gap-2 text-sm font-bold text-ink"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="grid h-7 w-7 place-items-center rounded-full bg-ink text-sun text-sm">i</span>
        How to perform this test
      </button>
      {open && (
        <div className="mt-2 bg-ink text-white p-3 text-sm space-y-2">
          {guidance.instrument && (
            <p>
              <span className="text-sun font-bold">Instrument. </span>
              {guidance.instrument}
            </p>
          )}
          <ol className="list-decimal pl-5 space-y-1">
            {guidance.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {guidance.connect && (
            <p>
              <span className="text-sun font-bold">Connect. </span>
              {guidance.connect}
            </p>
          )}
          {guidance.safety && (
            <p>
              <span className="text-sun font-bold">Safety. </span>
              {guidance.safety}
            </p>
          )}
          {guidance.acceptable && (
            <p>
              <span className="text-sun font-bold">Acceptable. </span>
              {guidance.acceptable}
            </p>
          )}
          <p className="font-bold text-sun">{guidance.clause}</p>
          <p className="text-xs text-white/80">{GUIDANCE_DISCLAIMER}</p>
        </div>
      )}
    </div>
  );
}

function SourceFlag({
  value,
  jobId,
  onConfirm,
}: {
  value: FieldValue;
  jobId: string;
  onConfirm: () => void;
}) {
  if (!value.source) return null;
  const thumb = value.source.attachmentId ? `/api/jobs/${jobId}/attachment/${value.source.attachmentId}` : undefined;
  const tone = value.source.confidence === "high" ? "bg-ink text-white" : value.source.confidence === "low" ? "bg-alert text-white" : "bg-sun text-ink";
  return (
    <div className="mt-2 flex items-center gap-2" data-testid="source-flag">
      {thumb && <img src={thumb} alt="" className="h-12 w-12 object-cover border-2 border-ink" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs font-bold px-2 py-1 ${tone}`}>{value.source.confidence}</span>
          <span className="text-xs font-bold truncate">{value.source.label}</span>
        </div>
        {value.source.excerpt && <p className="text-xs text-muted mt-1 line-clamp-2">{value.source.excerpt}</p>}
        {value.source.url && (
          <a className="text-xs underline" href={value.source.url} target="_blank" rel="noreferrer">
            Datasheet
          </a>
        )}
      </div>
      {!value.confirmed && (
        <button type="button" className="tap px-3 bg-sun text-ink font-bold text-sm" onClick={onConfirm}>
          Confirm
        </button>
      )}
      {value.confirmed && <span className="text-xs font-bold text-ok">Confirmed</span>}
    </div>
  );
}

export function FieldControl({
  field,
  id,
  value,
  jobId,
  siblings,
  allValues,
  onChange,
  onSet,
  error,
}: {
  field: FieldDef;
  id: string;
  value: FieldValue;
  jobId: string;
  siblings: Record<string, FieldValue | undefined>;
  /** Whole sheet, for limits that come from the data plate. */
  allValues?: Record<string, FieldValue | undefined>;
  onChange: (next: FieldValue) => void;
  /** Set several fields at once (staff picker fills name, licence and SAA). */
  onSet?: (patch: Record<string, FieldValue>) => void;
  error?: string;
}) {
  const expected = field.expectedField ? siblings[field.expectedField]?.value : undefined;
  const limits = field.type === "number" && allValues ? dynamicLimits(id, allValues) : null;
  const hint = limitText(limits, field.unit);
  const warn =
    field.type === "number" && value.value && value.value !== "na"
      ? allValues
        ? fieldWarning(field, id, value.value, allValues, expected)
        : rangeWarning(field, value.value, expected)
      : null;
  const set = (patch: Partial<FieldValue>) => onChange({ ...value, ...patch, confirmed: patch.confirmed ?? true });
  const shown = error;
  const fromRoster = Boolean(field.staffOf && value.staffId && value.staffId !== "other" && value.value);
  const errorId = `field-${id}-error`;
  const inputId = `input-${id}`;

  return (
    <div
      id={`field-${id}`}
      tabIndex={-1}
      data-testid={`field-${id}`}
      aria-invalid={shown ? true : undefined}
      aria-describedby={shown ? errorId : undefined}
      className={`p-3 border-2 ${shown ? "border-alert bg-red-50" : "border-line bg-surface"} ${field.group && !id.endsWith(".present") ? "ml-4 border-l-4 border-l-sun" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <label className="font-bold leading-tight" htmlFor={inputId}>
          {field.label}
          {field.required && <span className="text-danger"> *</span>}
        </label>
        {field.unit && <span className="text-sm font-bold text-muted">{field.unit}</span>}
      </div>
      {field.hint && <p className="text-sm text-muted mt-1">{field.hint}</p>}
      {hint && (
        <p className="text-sm font-bold mt-1" data-testid={`expected-${id}`}>
          {hint}
        </p>
      )}

      {field.type === "passfail" && (
        <div className="grid grid-cols-3 gap-2 mt-3" role="group" aria-label={field.label}>
          {(
            [
              ["pass", "Pass"],
              ["fail", "Fail"],
              ["na", "N/A"],
            ] as const
          )
            .filter(([key]) => key !== "na" || field.allowNa !== false)
            .map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`tap font-bold border-2 border-ink ${value.value === key ? (key === "fail" ? "bg-danger text-white" : key === "na" ? "bg-ink text-white" : "bg-ok text-white") : "bg-white"}`}
                onClick={() => set({ value: key })}
              >
                {label}
              </button>
            ))}
        </div>
      )}

      {field.type === "choice" && (
        <div className={`grid gap-2 mt-3 ${(field.options || []).length === 3 ? "grid-cols-3" : "grid-cols-2"}`} role="group" aria-label={field.label}>
          {(field.options || []).map((opt) => {
            const on = value.value === opt;
            const hazardRow = id.endsWith(".present");
            const bad = hazardRow ? opt === "Yes" : field.badValues?.includes(opt) || opt === "High" || opt === "Extreme";
            const tone = on ? (bad ? "bg-danger text-white" : opt === "Medium" ? "bg-sun text-ink" : opt === "N/A" ? "bg-ink text-white" : "bg-ok text-white") : "bg-white";
            return (
              <button key={opt} type="button" data-testid={`choice-${id}-${opt}`} aria-pressed={on} className={`tap font-bold border-2 border-ink ${tone}`} onClick={() => set({ value: on ? "" : opt })}>
                {opt}
              </button>
            );
          })}
        </div>
      )}

      {field.type === "multi" && (
        <div className="mt-3 space-y-2" role="group" aria-label={field.label}>
          {(field.options || []).map((opt) => {
            const picked = (value.value || "").split("; ").filter(Boolean);
            const on = picked.includes(opt);
            return (
              <label key={opt} className="flex items-start gap-3 bg-white border-2 border-line p-2">
                <input
                  type="checkbox"
                  className="mt-1 h-6 w-6 shrink-0"
                  checked={on}
                  onChange={() => {
                    const next = on ? picked.filter((p) => p !== opt) : [...picked, opt];
                    const ordered = (field.options || []).filter((o) => next.includes(o));
                    set({ value: ordered.join("; ") });
                  }}
                />
                <span>{opt}</span>
              </label>
            );
          })}
          {field.allowOther && (
            <input
              className="w-full border-2 border-ink px-3 py-3 bg-white"
              placeholder="Other control"
              value={value.note || ""}
              onChange={(e) => set({ note: e.target.value })}
            />
          )}
        </div>
      )}

      {field.type === "time" && (
        <input id={inputId} type="time" className="mt-3 w-full text-lg border-2 border-ink px-3 py-3 bg-white" value={value.value} onChange={(e) => set({ value: e.target.value })} />
      )}

      {field.type === "choice" && (field.badValues?.includes(value.value) || field.id === "proceed" && value.value === "No") && (
        <input
          className="mt-2 w-full border-2 border-alert px-3 py-3"
          placeholder="Note required: what will you do?"
          value={value.note || ""}
          onChange={(e) => onChange({ ...value, note: e.target.value, confirmed: true })}
        />
      )}

      {field.type === "number" && value.value !== "na" && (
        <input
          id={inputId}
          inputMode="decimal"
          className={`mt-3 w-full text-2xl font-bold border-2 px-3 py-3 ${warn ? "border-danger bg-red-50" : "border-ink bg-white"}`}
          value={value.value}
          onChange={(e) => set({ value: e.target.value })}
        />
      )}

      {field.staff && (
        <StaffPicker
          field={field}
          id={id}
          value={value}
          allValues={allValues || {}}
          onSet={(patch) => (onSet ? onSet(patch) : patch[id] && onChange(patch[id]))}
        />
      )}

      {field.type === "staffMulti" && <StaffMultiPicker field={field} id={id} value={value} onChange={onChange} />}

      {(field.type === "text" || field.type === "date") && !field.staff && value.value !== "na" && (
        <input
          id={inputId}
          type={field.type === "date" ? "datetime-local" : "text"}
          className={`mt-3 w-full text-lg border-2 px-3 py-3 ${fromRoster ? "border-line bg-paper font-bold" : "border-ink bg-white"}`}
          value={value.value}
          readOnly={fromRoster}
          data-testid={field.staffOf ? `staff-detail-${id}` : undefined}
          placeholder={field.staffOf && !fromRoster ? "Type for a subcontractor" : field.placeholder}
          onChange={(e) => set({ value: e.target.value, staffId: field.staffOf ? "other" : value.staffId })}
        />
      )}
      {(field.id === "nmi" || field.id === "meterNumber") && siteIdProblem(field.id, value.value || "") && (
        <p className="text-sm font-bold text-danger mt-1" data-testid={`siteid-warning-${id}`}>
          {siteIdProblem(field.id, value.value || "")}
        </p>
      )}
      {fromRoster && <p className="text-xs text-muted mt-1">From the Infinity staff list. Pick Other above to type different details.</p>}

      {field.type === "textarea" && (
        <textarea
          id={inputId}
          className="mt-3 w-full min-h-28 text-lg border-2 border-ink px-3 py-3 bg-white"
          value={value.value}
          onChange={(e) => set({ value: e.target.value })}
        />
      )}

      {field.type === "select" && value.value !== "na" && (
        <select
          id={inputId}
          className="mt-3 w-full tap text-lg border-2 border-ink px-3 bg-white"
          value={value.value}
          onChange={(e) => set({ value: e.target.value })}
        >
          <option value="">Choose</option>
          {(field.options || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      )}

      {field.type === "signature" && <SignaturePad value={value.value} onChange={(data) => set({ value: data })} />}

      {field.allowNa && field.type !== "passfail" && field.type !== "signature" && (
        <button
          type="button"
          className="mt-2 text-sm font-bold underline"
          onClick={() => set({ value: value.value === "na" ? "" : "na" })}
        >
          {value.value === "na" ? "Enter a value instead" : "Not available"}
        </button>
      )}

      {value.value === "na" && field.type !== "passfail" && (
        <input
          className="mt-2 w-full border-2 border-ink px-3 py-3"
          placeholder="Reason this is N/A"
          value={value.naReason || ""}
          onChange={(e) => onChange({ ...value, value: "na", naReason: e.target.value, confirmed: true })}
        />
      )}
      {field.type === "passfail" && value.value === "na" && (
        <input
          className="mt-2 w-full border-2 border-ink px-3 py-3"
          placeholder="Reason for N/A"
          value={value.naReason || ""}
          onChange={(e) => onChange({ ...value, naReason: e.target.value, confirmed: true })}
        />
      )}
      {(field.noteRequired || value.value === "fail") && value.value && value.value !== "na" && (
        <input
          className="mt-2 w-full border-2 border-line px-3 py-3"
          placeholder={field.noteRequired || value.value === "fail" ? "Note required" : "Note (optional)"}
          value={value.note || ""}
          onChange={(e) => onChange({ ...value, note: e.target.value, confirmed: true })}
        />
      )}

      {warn && !shown && <p className="mt-2 font-bold text-alert">{warn}</p>}
      {shown && (
        <p id={errorId} className="mt-2 font-bold text-alert" role="alert">
          {shown}
        </p>
      )}
      <SourceFlag value={value} jobId={jobId} onConfirm={() => onChange({ ...value, confirmed: true })} />
      <GuidancePanel guidance={field.guidance} forceOpen={!!shown} />
      {field.photoEvidence && (
        <label className="mt-3 tap inline-flex items-center px-3 bg-ink text-sun font-bold cursor-pointer" data-testid={`photo-${id}`}>
          {field.photoPrompt ? (value.photoDataUrl ? "Replace photo" : "Take photo") : field.type === "text" && !field.guidance ? "Add photo" : "Photo of this check"}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const photoDataUrl = await fileToDataUrl(file);
              onChange({ ...value, photoDataUrl, confirmed: true });
            }}
          />
        </label>
      )}
      {value.photoDataUrl && <img src={value.photoDataUrl} alt="" className="mt-2 h-20 w-20 object-cover border-2 border-ink" />}
    </div>
  );
}

export function SignaturePad({ value, onChange }: { value: string; onChange: (data: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (value.startsWith("data:image")) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.src = value;
    }
  }, [value]);

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = ref.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  return (
    <div className="mt-3">
      <canvas
        ref={ref}
        width={600}
        height={180}
        className="w-full h-32 bg-white border-2 border-ink touch-none"
        onPointerDown={(e) => {
          drawing.current = true;
          const ctx = ref.current?.getContext("2d");
          if (!ctx) return;
          const p = point(e);
          ctx.strokeStyle = "#121212";
          ctx.lineWidth = 4;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = ref.current?.getContext("2d");
          if (!ctx) return;
          const p = point(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={() => {
          drawing.current = false;
          if (ref.current) onChange(ref.current.toDataURL("image/png"));
        }}
      />
      <button
        type="button"
        className="mt-2 text-sm font-bold underline"
        onClick={() => {
          const canvas = ref.current;
          const ctx = canvas?.getContext("2d");
          if (!canvas || !ctx) return;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          onChange("");
        }}
      >
        Clear signature
      </button>
    </div>
  );
}

export function sectionFields(section: SectionDef, values: Record<string, FieldValue>, count: number) {
  if (!section.repeat)
    return section.fields
      .filter((field) => fieldVisible(field, values))
      .map((field) => ({ id: field.id, field, repeatIndex: undefined as number | undefined }));
  const n = Math.max(section.repeat.min, Math.min(section.repeat.max, count || 1));
  const rows = [];
  for (let i = 1; i <= n; i++) {
    for (const field of section.fields) {
      if (fieldVisible(field, values, `s${i}.`)) rows.push({ id: repeatFieldId(i, field.id), field, repeatIndex: i });
    }
  }
  return rows;
}
