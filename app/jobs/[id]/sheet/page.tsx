"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Header } from "@/components/Header";
import { FieldControl, sectionFields } from "@/components/Fields";
import { SignageBlock } from "@/components/SignageBlock";
import { draftKey, enqueueUpload, kvGet, kvSet } from "@/lib/client/db";
import { applyDemoFill } from "@/lib/demo-fill";
import { sectionsFor, signageFor, stringCountFrom } from "@/lib/sheets/load";
import { blockingIssues, issuesForDraft } from "@/lib/sheets/validate";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";

function scribble(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 180;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#121212";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(30, 110);
  ctx.bezierCurveTo(80, 20, 140, 150, 220, 70);
  ctx.bezierCurveTo(280, 20, 340, 140, 520, 60);
  ctx.stroke();
  return canvas.toDataURL("image/png");
}

export default function SheetPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [draft, setDraft] = useState<SheetDraft | null>(null);
  const [step, setStep] = useState(0);
  const [vision, setVision] = useState<"none" | "mock" | "openai" | "anthropic">("mock");
  const [mode, setMode] = useState("mock");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<{ uuid: string; name: string }[]>([]);
  const draftRef = useRef<SheetDraft | null>(null);
  draftRef.current = draft;

  useEffect(() => {
    kvGet<SheetDraft>(draftKey(params.id)).then((saved) => {
      if (!saved) {
        router.replace(`/jobs/${params.id}`);
        return;
      }
      setDraft(saved);
    });
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setVision(data.vision);
        setMode(data.mode);
      });
    fetch(`/api/jobs/${params.id}`)
      .then((r) => r.json())
      .then((data) => setAttachments(data.attachments || []))
      .catch(() => undefined);
  }, [params.id, router]);

  useEffect(() => {
    if (!draft) return;
    const handle = setTimeout(() => {
      kvSet(draftKey(draft.jobId), { ...draft, updatedAt: new Date().toISOString() });
    }, 400);
    return () => clearTimeout(handle);
  }, [draft]);

  useEffect(() => {
    const currentDraft = draftRef.current;
    if (!currentDraft || vision === "none") return;
    const signageIndex = sectionsFor(currentDraft.templateId).findIndex((s) => s.id === "completion");
    if (step !== signageIndex) return;
    let cancel = false;
    (async () => {
      const next = { ...currentDraft.signage };
      let changed = false;
      for (const sectionDef of signageFor(currentDraft.templateId)) {
        const state = next[sectionDef.id];
        if (!state?.photos?.length || state.ai || state.fallbackManual) continue;
        const res = await fetch(`/api/jobs/${currentDraft.jobId}/signage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            templateId: currentDraft.templateId,
            sectionId: sectionDef.id,
            photos: state.photos,
          }),
        });
        const data = await res.json();
        if (!res.ok) continue;
        next[sectionDef.id] = { ...state, ai: data.ai, fallbackManual: !!data.fallbackManual, fallbackMessage: data.message };
        changed = true;
      }
      if (changed && !cancel) {
        setDraft((prev) => (prev ? { ...prev, signage: { ...prev.signage, ...next } } : prev));
      }
    })();
    return () => {
      cancel = true;
    };
  }, [step, vision]);

  const sections = draft ? sectionsFor(draft.templateId) : [];
  const steps = useMemo(() => {
    const list: { id: string; title: string; kind: "section" | "signage" }[] = [];
    for (const section of sections) {
      if (section.id === "completion") list.push({ id: "signage", title: "Mandatory signage & labels", kind: "signage" });
      list.push({ id: section.id, title: section.title, kind: "section" });
    }
    if (!list.some((s) => s.kind === "signage")) list.push({ id: "signage", title: "Mandatory signage & labels", kind: "signage" });
    return list;
  }, [sections]);

  if (!draft) {
    return (
      <>
        <Header back={`/jobs/${params.id}`} title="SHEET" />
        <main className="p-4">Opening the draft saved on this phone…</main>
      </>
    );
  }

  const current = steps[Math.min(step, steps.length - 1)];
  const section = sections.find((s) => s.id === current.id);
  const issues = issuesForDraft(draft, vision);
  const blocked = blockingIssues(issues);
  const count = stringCountFrom(draft.values);
  const manualSignage = vision === "none";

  function setValue(id: string, next: FieldValue) {
    setDraft({ ...draft!, values: { ...draft!.values, [id]: next } });
  }

  function confirmStep() {
    if (!section) return;
    const ids = new Set(sectionFields(section, draft!.values, count).map((row) => row.id));
    const values = { ...draft!.values };
    for (const id of ids) {
      if (values[id]?.source && values[id].value) values[id] = { ...values[id], confirmed: true };
    }
    setDraft({ ...draft!, values });
  }

  async function finalise() {
    const sheet = draft;
    if (!sheet) return;
    const still = blockingIssues(issuesForDraft(sheet, vision));
    if (still.length) {
      setError(`${still.length} item${still.length === 1 ? "" : "s"} still to finish.`);
      const first = still[0];
      const index = steps.findIndex((s) => s.id === first.sectionId || (first.sectionId === "signage" && s.kind === "signage"));
      if (index >= 0) setStep(index);
      return;
    }
    if (sheet.values.installerName?.value) {
      localStorage.setItem(
        "ies-tech",
        JSON.stringify({
          name: sheet.values.installerName.value,
          licence: sheet.values.installerLicence?.value || "",
        }),
      );
    }
    const body = { templateId: sheet.templateId, values: sheet.values, signage: sheet.signage };
    setBusy(true);
    setError("");
    await kvSet(`pending:${sheet.jobId}`, body);
    if (!navigator.onLine) {
      await enqueueUpload({
        id: `${Date.now()}`,
        jobId: sheet.jobId,
        filename: "queued.pdf",
        body,
        createdAt: new Date().toISOString(),
      });
      router.push(`/jobs/${sheet.jobId}/done?queued=1`);
      return;
    }
    try {
      const res = await fetch(`/api/jobs/${sheet.jobId}/finalise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.status === 422) {
        setError(data.error || "Still incomplete.");
        setBusy(false);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Upload failed");
      await kvSet("last-result", { ...data, jobId: sheet.jobId });
      await kvSet(`pending:${sheet.jobId}`, null);
      router.push(`/jobs/${sheet.jobId}/done`);
    } catch (err) {
      await enqueueUpload({
        id: `${Date.now()}`,
        jobId: sheet.jobId,
        filename: "queued.pdf",
        body,
        createdAt: new Date().toISOString(),
      });
      setError(err instanceof Error ? err.message : "Upload failed. It is queued on this phone.");
      setBusy(false);
      router.push(`/jobs/${sheet.jobId}/done?queued=1`);
    }
  }

  const stepIssues = issues.filter((issue) => issue.sectionId === current.id || (current.kind === "signage" && issue.sectionId === "signage"));

  return (
    <>
      <Header back={`/jobs/${params.id}`} title={`STEP ${step + 1} OF ${steps.length}`} />
      <main className="px-4 py-4 max-w-lg mx-auto pb-36">
        <p className="text-xs font-bold text-muted">Draft saved on this phone</p>
        <div className="mt-2 h-2 bg-line">
          <div className="h-2 bg-sun" style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
        </div>
        <label className="block mt-3 text-sm font-bold">
          Jump to
          <select className="mt-1 w-full tap border-2 border-ink bg-white px-2" value={step} onChange={(e) => setStep(Number(e.target.value))}>
            {steps.map((item, index) => (
              <option key={item.id} value={index}>
                {index + 1}. {item.title}
              </option>
            ))}
          </select>
        </label>
        <h1 className="text-2xl font-bold mt-4 leading-tight">{current.title}</h1>
        {section?.mandatory && <p className="mt-1 text-xs font-bold bg-ink text-sun inline-block px-2 py-1">MANDATORY · {section.standard}</p>}
        {section?.summary && <p className="mt-2 text-sm">{section.summary}</p>}
        {blocked.length > 0 && (
          <p className="mt-3 text-sm font-bold">
            {blocked.length} still to confirm or record before this can be saved to ServiceM8.
          </p>
        )}

        {current.kind === "section" && section && (
          <div className="mt-4 space-y-3" data-testid={`section-${section.id}`}>
            {sectionFields(section, draft.values, count).map((row) => {
              const siblingPrefix = row.repeatIndex ? `s${row.repeatIndex}.` : "";
              const siblings: Record<string, FieldValue | undefined> = {};
              if (row.field.expectedField) {
                siblings[row.field.expectedField] = draft.values[`${siblingPrefix}${row.field.expectedField}`];
              }
              return (
                <div key={row.id}>
                  {row.repeatIndex && row.field.id === section.fields[0]?.id && (
                    <h2 className="font-bold text-lg">
                      {section.repeat?.label} {row.repeatIndex}
                    </h2>
                  )}
                  <FieldControl
                    field={row.field}
                    id={row.id}
                    jobId={draft.jobId}
                    value={draft.values[row.id] || { value: "" }}
                    siblings={siblings}
                    onChange={(next) => setValue(row.id, next)}
                  />
                </div>
              );
            })}
            <button type="button" className="tap w-full border-2 border-ink font-bold" onClick={confirmStep}>
              Confirm prefilled values on this step
            </button>
          </div>
        )}

        {current.kind === "signage" && (
          <div className="mt-4 space-y-4" data-testid="signage-step">
            <p className="text-sm">
              Three photos cover the stickers. Open the list if you need the wording. The check tells you what is missing or wrong. With no vision key, tick each area yourself.
            </p>
            {signageFor(draft.templateId).map((sectionDef) => (
              <SignageBlock
                key={sectionDef.id}
                section={sectionDef}
                templateId={draft.templateId}
                state={draft.signage[sectionDef.id] || { photos: [] }}
                jobId={draft.jobId}
                attachments={attachments}
                manual={manualSignage}
                onChange={(next) => setDraft({ ...draft, signage: { ...draft.signage, [sectionDef.id]: next } })}
              />
            ))}
          </div>
        )}

        {stepIssues.length > 0 && (
          <ul className="mt-4 space-y-1">
            {stepIssues.map((issue) => (
              <li key={`${issue.id}-${issue.kind}`} className={`text-sm font-bold ${issue.kind === "warning" ? "text-danger" : "text-ink"}`}>
                {issue.label}: {issue.message}
              </li>
            ))}
          </ul>
        )}
        {error && <p className="mt-4 font-bold text-danger">{error}</p>}
        {mode === "mock" && current.id === "completion" && (
          <button
            type="button"
            className="mt-4 tap w-full border-2 border-ink font-bold"
            data-testid="demo-fill"
            onClick={() => setDraft(applyDemoFill(draft, draft.values.signature?.value?.startsWith("data:") ? draft.values.signature.value : scribble()))}
          >
            Mock only: mark empty checks Pass
          </button>
        )}
      </main>
      <div className="fixed bottom-0 inset-x-0 bg-ink p-3 flex gap-2 safe-bottom">
        <button type="button" className="tap px-4 bg-white text-ink font-bold" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
          Back
        </button>
        {step < steps.length - 1 ? (
          <button type="button" className="tap flex-1 bg-sun text-ink font-bold text-lg" onClick={() => setStep((s) => s + 1)}>
            Next
          </button>
        ) : (
          <button type="button" data-testid="save-job" className="tap flex-1 bg-sun text-ink font-bold text-lg disabled:opacity-50" disabled={busy} onClick={finalise}>
            {busy ? "Saving to ServiceM8…" : "Save to ServiceM8"}
          </button>
        )}
      </div>
    </>
  );
}
