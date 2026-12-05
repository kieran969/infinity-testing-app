"use client";

import { platePhotos, scanConflict, scanFields, type JobScan } from "@/lib/client/job-scan";
import { makeModel } from "@/lib/sheets/merge";

const SLOTS = [
  ["inverter", "Inverter"],
  ["battery", "Battery"],
  ["panel", "Panel"],
] as const;

/** What the app found in the ServiceM8 diary. Never blocks the tech. */
export function ScanBanner({ scan, jobId, onRetry }: { scan: JobScan; jobId: string; onRetry?: () => void }) {
  if (scan.status === "idle") return null;
  if (scan.status === "reading") {
    return (
      <div className="mt-4 border-2 border-ink bg-sun p-3" role="status" aria-live="polite" data-testid="scan-banner">
        <p className="font-bold text-sm">{scan.step || "Reading ServiceM8…"}</p>
        {scan.total > 0 && (
          <div className="mt-2 h-2 bg-white">
            <div className="h-2 bg-ink" style={{ width: `${Math.round((scan.prepared / scan.total) * 90) + 5}%` }} />
          </div>
        )}
        <p className="text-xs mt-1">You can keep going. Found values fill in when ready.</p>
      </div>
    );
  }
  if (scan.status === "error") {
    return (
      <div className="mt-4 border-2 border-alert bg-red-50 p-3" role="status" data-testid="scan-banner">
        <p className="font-bold text-sm">Could not read the ServiceM8 photos: {scan.error}</p>
        {onRetry && (
          <button type="button" className="tap mt-2 px-3 border-2 border-ink font-bold text-sm" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  }
  const found = SLOTS.map(([slot, label]) => ({ slot, label, ids: platePhotos(scan, slot) })).filter((s) => s.ids.length);
  const fields = scanFields(scan);
  const conflict = scanConflict(scan);
  return (
    <div className="mt-4 border-2 border-ink bg-white p-3" role="status" data-testid="scan-banner">
      <p className="font-bold text-sm">
        {found.length
          ? `Data plates found in ServiceM8: ${found.map((s) => s.label.toLowerCase()).join(", ")}.`
          : scan.classes.length
            ? `No data plate photos in the ${scan.classes.length} newest ServiceM8 photos`
            : "No photos to read in ServiceM8"}
      </p>
      {found.length > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {found.flatMap((s) =>
            s.ids.slice(0, 2).map((id) => (
              <figure key={id} className="shrink-0">
                <img src={`/api/jobs/${jobId}/attachment/${id}`} alt={`${s.label} data plate`} className="h-16 w-16 object-cover border-2 border-ink" loading="lazy" />
                <figcaption className="text-[10px] font-bold">{s.label}</figcaption>
              </figure>
            )),
          )}
        </div>
      )}
      {scan.equipment.length > 0 && (
        <ul className="mt-2 text-xs space-y-1" data-testid="scan-equipment">
          {scan.equipment.map((e, i) => (
            <li key={i}>
              <span className="font-bold">{e.kind[0].toUpperCase() + e.kind.slice(1)}:</span> {e.qty ? `${e.qty} × ` : ""}
              {makeModel(e.make, e.model)}
            </li>
          ))}
          <li className="text-muted">
            From the job documents{scan.documents.length ? ` (${scan.documents.length} read)` : ""}
            {conflict ? ", not used" : ""}.
          </li>
          {conflict && (
            <li className="font-bold text-danger" data-testid="scan-conflict">
              {conflict}
            </li>
          )}
        </ul>
      )}
      {fields.length > 0 && <p className="text-xs mt-2">{fields.length} values ready to pre-fill. Check each one against the plate.</p>}
    </div>
  );
}
