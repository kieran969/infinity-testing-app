"use client";

import { useEffect, useState } from "react";
import { fileToDataUrl } from "@/lib/client/photos";
import type { SignageSectionDef, SignageSectionState, StickerDef } from "@/lib/sheets/types";

function LabelMock({ sticker }: { sticker: StickerDef }) {
  const danger = sticker.tone !== "info";
  return (
    <div className={`border-2 border-ink px-2 py-2 text-xs font-bold leading-tight ${danger ? "bg-sun text-ink" : "bg-white text-ink"}`}>
      <div className="flex gap-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center border-2 border-ink text-base">{danger ? "!" : "DC"}</span>
        <span>{sticker.wording}</span>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = {
  present: "Present",
  missing: "Missing",
  wrong: "Wrong sign",
  illegible: "Illegible",
  not_visible: "Not in photo",
};

export function SignageBlock({
  section,
  state,
  jobId,
  templateId,
  attachments,
  manual,
  onChange,
  error,
}: {
  section: SignageSectionDef;
  state: SignageSectionState;
  jobId: string;
  templateId: string;
  attachments: { uuid: string; name: string }[];
  manual: boolean;
  onChange: (next: SignageSectionState) => void;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  useEffect(() => {
    if (error) setOpen(true);
  }, [error]);

  async function addFile(file: File) {
    const dataUrl = await fileToDataUrl(file);
    onChange({ ...state, photos: [...state.photos, { name: file.name, dataUrl }], ai: undefined, fallbackManual: false });
  }

  async function addJobPhoto(uuid: string, name: string) {
    const res = await fetch(`/api/jobs/${jobId}/attachment/${uuid}`);
    const blob = await res.blob();
    const dataUrl = await fileToDataUrl(new File([blob], name, { type: blob.type || "image/jpeg" }));
    onChange({
      ...state,
      photos: [...state.photos, { name, attachmentId: uuid, dataUrl }],
      ai: undefined,
      fallbackManual: false,
    });
  }

  async function check() {
    setChecking(true);
    setCheckError("");
    try {
      const res = await fetch(`/api/jobs/${jobId}/signage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId,
          sectionId: section.id,
          photos: state.photos.map((p) => ({ name: p.name, dataUrl: p.dataUrl, attachmentId: p.attachmentId })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Check failed");
      onChange({
        ...state,
        ai: data.ai,
        fallbackManual: !!data.fallbackManual,
        fallbackMessage: data.message,
      });
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : "Check failed");
    } finally {
      setChecking(false);
    }
  }

  return (
    <section
      id={`field-signage.${section.id}`}
      tabIndex={-1}
      aria-invalid={error ? true : undefined}
      className={`p-3 space-y-3 border-2 ${error ? "border-alert bg-red-50" : "border-line bg-surface"}`}
      data-testid={`signage-${section.id}`}
    >
      <div>
        <h3 className="text-xl font-bold">{section.title}</h3>
        <p className="text-sm text-muted mt-1">{section.where}</p>
      </div>
      <button type="button" className="text-sm font-bold underline" onClick={() => setOpen((v) => !v)}>
        {open ? "Hide required stickers" : "Required stickers and where they go"}
      </button>
      {open && (
        <ul className="space-y-3">
          {section.stickers.map((sticker) => (
            <li key={sticker.id} className="space-y-1">
              <LabelMock sticker={sticker} />
              <p className="text-sm font-bold">{sticker.name}</p>
              <p className="text-sm">Where: {sticker.where}</p>
              <p className="text-xs text-muted">{sticker.clause}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <label className="tap inline-flex items-center px-3 bg-sun text-ink font-bold cursor-pointer">
          Take photo
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => e.target.files?.[0] && addFile(e.target.files[0])} />
        </label>
        <label className="tap inline-flex items-center px-3 bg-ink text-white font-bold cursor-pointer">
          Camera roll
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && addFile(e.target.files[0])} />
        </label>
      </div>
      {attachments.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {attachments.map((att) => (
            <button key={att.uuid} type="button" className="shrink-0" onClick={() => addJobPhoto(att.uuid, att.name)}>
              <img src={`/api/jobs/${jobId}/attachment/${att.uuid}`} alt={att.name} className="h-16 w-16 object-cover border-2 border-ink" />
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2 overflow-x-auto">
        {state.photos.map((photo, index) => (
          <img key={index} src={photo.dataUrl} alt="" className="h-20 w-20 object-cover border-2 border-ink" />
        ))}
      </div>
      {!manual && (
        <button type="button" className="tap w-full bg-ink text-sun font-bold" disabled={!state.photos.length || checking} onClick={check}>
          {checking ? "Checking labels…" : "Check these photos"}
        </button>
      )}
      {checkError && <p className="text-alert font-bold">{checkError}</p>}
      {error && (
        <p id={`field-signage.${section.id}-error`} className="font-bold text-alert" role="alert">
          {error}
        </p>
      )}
      {state.fallbackMessage && <p className="text-sm">{state.fallbackMessage}</p>}
      {state.ai && (
        <div className="space-y-2">
          <p className={`inline-block px-3 py-2 font-bold ${state.ai.overall === "correct" ? "bg-ok text-white" : "bg-danger text-white"}`}>
            {state.ai.overall === "correct" ? "Correct" : "Needs attention"}
          </p>
          <p>{state.ai.summary}</p>
          <ul className="space-y-2">
            {state.ai.items.map((item) => {
              const sticker = section.stickers.find((s) => s.id === item.id);
              const bad = item.status !== "present";
              return (
                <li key={item.id} className="border border-line p-2">
                  <p className={`font-bold ${bad ? "text-danger" : "text-ok"}`}>
                    {STATUS_LABEL[item.status] || item.status} — {sticker?.name || item.id}
                  </p>
                  <p className="text-sm">{item.reason}</p>
                  {bad && sticker && (
                    <p className="text-sm mt-1">
                      Correct label: <span className="font-bold">{sticker.wording}</span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <label className="block text-sm font-bold">
            Override note {state.ai.overall === "needs_attention" ? "(required to save)" : "(optional)"}
            <textarea
              className="mt-1 w-full min-h-20 border-2 border-ink p-2 font-normal"
              value={state.overrideNote || ""}
              onChange={(e) => onChange({ ...state, overrideNote: e.target.value })}
            />
          </label>
        </div>
      )}
      {(manual || state.fallbackManual) && (
        <div className="space-y-2">
          <label className="flex items-center gap-3 tap">
            <input
              type="checkbox"
              className="h-6 w-6"
              checked={!!state.manualTick}
              onChange={(e) => onChange({ ...state, manualTick: e.target.checked, manualNa: false })}
            />
            <span className="font-bold">All required labels in this area are fitted, legible and in the right place</span>
          </label>
          <button type="button" className="text-sm font-bold underline" onClick={() => onChange({ ...state, manualNa: !state.manualNa, manualTick: false })}>
            {state.manualNa ? "Undo N/A" : "N/A for this area"}
          </button>
          <textarea
            className="w-full min-h-20 border-2 border-ink p-2"
            placeholder={state.manualNa ? "Reason this area is N/A" : "Note if something needs attention"}
            value={state.manualNote || ""}
            onChange={(e) => onChange({ ...state, manualNote: e.target.value })}
          />
        </div>
      )}
    </section>
  );
}
