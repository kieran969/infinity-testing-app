"use client";

import { Suspense, useEffect, useState } from "react";
import { readProfile } from "@/lib/client/staff";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Header } from "@/components/Header";
import { ScanBanner } from "@/components/ScanBanner";
import { kvSet } from "@/lib/client/db";
import { draftKeyFor } from "@/lib/forms/runtime";
import { isFormTemplate } from "@/lib/sheets/load";
import { getJobScan, newestPhotos, platePhotos, scanFields, startJobScan, useJobScan } from "@/lib/client/job-scan";
import { enrichValues, mergeScanFields } from "@/lib/sheets/merge";
import { fileToDataUrl, urlToDataUrl } from "@/lib/client/photos";
import { platesFor, signageFor } from "@/lib/sheets/load";
import type { FieldValue, PlateSlotState, SheetDraft, SignageSectionState } from "@/lib/sheets/types";

type Att = { uuid: string; name: string; fileType?: string; timestamp?: string; kind?: "image" | "pdf" | "other" };

export default function PlatesPage() {
  return (
    <Suspense fallback={<main className="p-4">Loading data plates…</main>}>
      <PlatesInner />
    </Suspense>
  );
}

function PlatesInner() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const templateId = search.get("template") || "solar-battery";
  const slots = platesFor(templateId);
  const [attachments, setAttachments] = useState<Att[]>([]);
  const [plates, setPlates] = useState<Record<string, PlateSlotState>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scan = useJobScan(params.id);

  useEffect(() => {
    const initial: Record<string, PlateSlotState> = {};
    for (const slot of slots) initial[slot.id] = { photos: [], unavailable: false, reason: "" };
    setPlates(initial);
    fetch(`/api/jobs/${params.id}`)
      .then((r) => r.json())
      .then((data) => {
        setAttachments(data.attachments || []);
        if (data.vision === "openai") startJobScan(params.id, data.attachments || []);
      })
      .catch(() => setError("Could not load job photos."));
    // slots identity changes each render if we depend on it; template id is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, templateId]);

  function update(id: string, patch: Partial<PlateSlotState>) {
    setPlates((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  async function addFile(slotId: string, file: File) {
    const dataUrl = await fileToDataUrl(file);
    const state = plates[slotId];
    update(slotId, { photos: [...state.photos, { name: file.name, dataUrl }], unavailable: false });
  }

  async function addJob(slotId: string, att: Att) {
    const dataUrl = await urlToDataUrl(`/api/jobs/${params.id}/attachment/${att.uuid}`);
    const state = plates[slotId];
    update(slotId, {
      photos: [...state.photos, { name: att.name, dataUrl, attachmentId: att.uuid }],
      unavailable: false,
    });
  }

  async function continueSheet() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/jobs/${params.id}/prefill`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId, plates }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not prefill.");
      const values: Record<string, FieldValue> = {};
      for (const [id, prefill] of Object.entries(data.fields || {}) as [string, { value: string; source: FieldValue["source"] }][]) {
        values[id] = { value: prefill.value, source: prefill.source, confirmed: false };
      }
      // Plate values read from photos and documents already in ServiceM8. Only fills empty fields; the scan may still be running (the sheet picks up late results).
      const merged = enrichValues(mergeScanFields(values, scanFields(getJobScan(params.id))).values).values as Record<string, FieldValue>;
      for (const key of Object.keys(values)) delete values[key];
      Object.assign(values, merged);
      // The electrician last picked on this phone fills the tester block when the job notes do not name one.
      const profile = readProfile();
      const device = { kind: "device" as const, label: "Saved on this phone", confidence: "high" as const };
      if (!values.installerName?.value && profile.name) {
        for (const [key, value] of [
          ["installerName", profile.name],
          ["installerLicence", profile.licence],
          ["cecNumber", profile.saa],
        ] as const) {
          if (value && !values[key]?.value) values[key] = { value, confirmed: false, staffId: profile.id, source: device };
        }
      }
      if (!values.testedAt) {
        const now = new Date();
        const p = (n: number) => String(n).padStart(2, "0");
        values.testedAt = {
          value: `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}T${p(now.getHours())}:${p(now.getMinutes())}`,
          confirmed: true,
          source: { kind: "device", label: "This phone", confidence: "high" },
        };
      }
      const signage: Record<string, SignageSectionState> = {};
      for (const section of signageFor(templateId)) {
        const sample = attachments.find((att) => att.uuid === section.sampleAttachmentId);
        if (sample) {
          const dataUrl = await urlToDataUrl(`/api/jobs/${params.id}/attachment/${sample.uuid}`);
          signage[section.id] = { photos: [{ name: sample.name, attachmentId: sample.uuid, dataUrl }] };
        } else {
          signage[section.id] = { photos: [] };
        }
      }
      const draft: SheetDraft = {
        jobId: params.id,
        templateId,
        values,
        plates,
        signage,
        updatedAt: new Date().toISOString(),
      };
      await kvSet(draftKeyFor(params.id, templateId), draft);
      router.push(isFormTemplate(templateId) ? `/jobs/${params.id}/sheet?t=${templateId}` : `/jobs/${params.id}/sheet`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the sheet.");
      setBusy(false);
    }
  }

  return (
    <>
      <Header back={`/jobs/${params.id}`} title="DATA PLATES" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-28" data-testid="plates">
        <h1 className="text-2xl font-bold">Photograph the data plates</h1>
        <p className="text-sm mt-2">Photos are optional. A missing plate photo will not stop you saving. Type any details the photo does not fill in.</p>
        <ScanBanner scan={scan} jobId={params.id} onRetry={() => startJobScan(params.id, attachments, { force: true })} />
        <div className="mt-4 space-y-4">
          {slots.map((slot) => {
            const state = plates[slot.id] || { photos: [], unavailable: false, reason: "" };
            const slotKind = (["inverter", "battery", "panel"] as const).find((k) => slot.id.includes(k));
            const foundIds = slotKind ? platePhotos(scan, slotKind) : [];
            const foundFields = slotKind ? scanFields(scan).filter((f) => f.plateSlot === slotKind || (f.kind === "document" && f.key.startsWith(slotKind))) : [];
            return (
              <section key={slot.id} className="bg-surface border border-line p-3" data-testid={`plate-${slot.id}`}>
                <h2 className="text-xl font-bold">{slot.title}</h2>
                <p className="text-sm mt-1">{slot.prompt}</p>
                {(foundIds.length > 0 || foundFields.length > 0) && (
                  <div className="mt-3 border-2 border-ink bg-white p-2" data-testid={`found-${slot.id}`}>
                    <p className="text-xs font-bold">{foundIds.length ? "From ServiceM8 photo" : "From ServiceM8 document"} · pre-filled, check on the sheet</p>
                    <div className="mt-2 flex gap-2">
                      {foundIds.slice(0, 3).map((id) => (
                        <img key={id} src={`/api/jobs/${params.id}/attachment/${id}`} alt={`${slot.title} found in ServiceM8`} className="h-16 w-16 object-cover border-2 border-ink" />
                      ))}
                      <ul className="text-xs min-w-0">
                        {foundFields.slice(0, 8).map((f) => (
                          <li key={`${f.kind}-${f.key}`} className="truncate">
                            <span className={`font-bold px-1 ${f.confidence === "high" ? "bg-ink text-white" : "bg-sun"}`}>{f.confidence}</span> {f.key.replace(/^(inverter|battery|panel)/, "")}: <b>{f.value}</b>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap gap-2 mt-3">
                  <label className="tap inline-flex items-center px-3 bg-sun text-ink font-bold cursor-pointer">
                    Take photo
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      onChange={(e) => e.target.files?.[0] && addFile(slot.id, e.target.files[0])}
                    />
                  </label>
                  <label className="tap inline-flex items-center px-3 bg-ink text-white font-bold cursor-pointer">
                    Camera roll
                    <input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && addFile(slot.id, e.target.files[0])} />
                  </label>
                </div>
                {newestPhotos(attachments, 40).length > 0 && (
                  <div className="mt-3">
                    <p className="text-xs font-bold text-muted">Or use a photo already on the job</p>
                    <div className="flex gap-2 overflow-x-auto mt-2">
                      {[...newestPhotos(attachments, 40)].sort((a, b) => Number(foundIds.includes(b.uuid)) - Number(foundIds.includes(a.uuid))).map((att) => (
                        <button key={att.uuid} type="button" onClick={() => addJob(slot.id, att)} data-testid={`use-${slot.id}-${att.uuid}`}>
                          <img src={`/api/jobs/${params.id}/attachment/${att.uuid}`} alt={att.name} className="h-20 w-20 object-cover border-2 border-ink" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex gap-2 mt-3">
                  {state.photos.map((photo, index) => (
                    <img key={index} src={photo.dataUrl} alt="" className="h-20 w-20 object-cover border-2 border-sun" />
                  ))}
                </div>
                <label className="mt-3 flex items-center gap-3">
                  <input
                    type="checkbox"
                    className="h-6 w-6"
                    checked={state.unavailable}
                    onChange={(e) => update(slot.id, { unavailable: e.target.checked })}
                  />
                  <span className="font-bold">Not available</span>
                </label>
                {state.unavailable && (
                  <input
                    className="mt-2 w-full border-2 border-ink px-3 py-3"
                    placeholder="Why can't you photograph it?"
                    value={state.reason}
                    onChange={(e) => update(slot.id, { reason: e.target.value })}
                  />
                )}
              </section>
            );
          })}
        </div>
        {error && <p className="mt-4 font-bold text-danger">{error}</p>}
      </main>
      <div className="fixed bottom-0 inset-x-0 bg-ink p-3 safe-bottom">
        <button type="button" disabled={busy} className="tap w-full max-w-lg mx-auto block bg-sun text-ink font-bold text-lg disabled:opacity-40" onClick={continueSheet}>
          {busy ? "Reading plates…" : "Prefill the sheet"}
        </button>
      </div>
    </>
  );
}
