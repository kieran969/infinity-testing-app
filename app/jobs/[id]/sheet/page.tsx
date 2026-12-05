"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { saveProfile, useStaff } from "@/lib/client/staff";
import { useParams, useRouter } from "next/navigation";
import { setAssistantContext } from "@/lib/client/assistant-context";
import { Header } from "@/components/Header";
import { FieldControl, sectionFields } from "@/components/Fields";
import { ScanBanner } from "@/components/ScanBanner";
import { SignageBlock } from "@/components/SignageBlock";
import { scanFields, startJobScan, useJobScan } from "@/lib/client/job-scan";
import { enrichValues, mergeScanFields } from "@/lib/sheets/merge";
import { enqueueUpload, kvGet, kvSet } from "@/lib/client/db";
import { rememberCompleted } from "@/lib/client/related";
import { draftKeyFor, pendingKeyFor } from "@/lib/forms/runtime";
import { applyFormDemoFill } from "@/lib/forms/demo";
import { applyDemoFill } from "@/lib/demo-fill";
import { flattenFields, getForm, isFormTemplate, sectionsFor, signageFor, stringCountFrom } from "@/lib/sheets/load";
import { blockingIssues, issuesById, issuesForDraft, requiredProgress } from "@/lib/sheets/validate";
import type { FieldValue, SheetDraft } from "@/lib/sheets/types";
import { setBrandOverrides, type BrandJson } from "@/config/warranty/brands";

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
  const staff = useStaff();
  const [step, setStep] = useState(0);
  const [vision, setVision] = useState<"none" | "mock" | "openai" | "anthropic">("mock");
  const [mode, setMode] = useState("mock");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<{ uuid: string; name: string; kind?: "image" | "pdf" | "other"; timestamp?: string }[]>([]);
  const scan = useJobScan(params.id);
  const [showErrors, setShowErrors] = useState(false);
  const pendingFocus = useRef<string | null>(null);
  const draftRef = useRef<SheetDraft | null>(null);
  draftRef.current = draft;

  // Warranty Claim: the office's brand table (server-side override), cached on the phone for offline use.
  const [brandsVersion, setBrandsVersion] = useState(0);
  useEffect(() => {
    if (!draft || draft.templateId !== "warranty-claim") return;
    try {
      const cached = localStorage.getItem("warranty-brands");
      if (cached) setBrandOverrides(JSON.parse(cached) as BrandJson[]);
    } catch {}
    fetch("/api/warranty/brands")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { rows?: BrandJson[] } | null) => {
        if (!d) return;
        setBrandOverrides(d.rows || []);
        try {
          localStorage.setItem("warranty-brands", JSON.stringify(d.rows || []));
        } catch {}
        setBrandsVersion((v) => v + 1);
      })
      .catch(() => undefined);
  }, [draft?.templateId]);
  void brandsVersion;

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t") || undefined;
    kvGet<SheetDraft>(draftKeyFor(params.id, t)).then((saved) => {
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
      .then((data) => {
        setAttachments(data.attachments || []);
        if (data.vision === "openai") startJobScan(params.id, data.attachments || []);
      })
      .catch(() => undefined);
  }, [params.id, router]);

  // Late ServiceM8 scan results and datasheet / calculated values. Never replaces anything typed or confirmed.
  const scanCount = scanFields(scan).length;
  const hasDraft = !!draft;
  useEffect(() => {
    if (!hasDraft) return;
    setDraft((d) => {
      if (!d) return d;
      const merged = mergeScanFields(d.values, scanFields(scan));
      const enriched = enrichValues(merged.values);
      if (!merged.changed.length && !enriched.changed.length) return d;
      return { ...d, values: enriched.values as SheetDraft["values"] };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasDraft, scanCount, scan.status]);

  useEffect(() => {
    if (!draft) return;
    const handle = setTimeout(() => {
      kvSet(draftKeyFor(draft.jobId, draft.templateId), { ...draft, updatedAt: new Date().toISOString() });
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
  const withSignage = draft ? signageFor(draft.templateId).length > 0 : false;
  const steps = useMemo(() => {
    const list: { id: string; title: string; kind: "section" | "signage" }[] = [];
    for (const section of sections) {
      if (section.id === "completion" && withSignage) list.push({ id: "signage", title: "Mandatory signage & labels", kind: "signage" });
      list.push({ id: section.id, title: section.title, kind: "section" });
    }
    if (withSignage && !list.some((s) => s.kind === "signage")) list.push({ id: "signage", title: "Mandatory signage & labels", kind: "signage" });
    return list;
  }, [sections, withSignage]);

  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`field-${id}`);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      const focusable = target.querySelector<HTMLElement>("input, select, textarea, button");
      (focusable || target).focus();
      pendingFocus.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [step, showErrors, draft]);

  const handlers = useRef<{ focus: (id: string) => void; review: (summary: string) => void }>({ focus: () => undefined, review: () => undefined });
  const stepNow = steps[Math.min(step, Math.max(0, steps.length - 1))];
  useEffect(() => {
    if (!draft) return;
    setAssistantContext({
      jobId: draft.jobId,
      job: {
        jobNumber: draft.values.jobNumber?.value,
        address: draft.values.siteAddress?.value,
        clientName: draft.values.clientName?.value || draft.values.customerName?.value,
      },
      templateId: draft.templateId,
      sectionId: stepNow?.kind === "section" ? stepNow.id : undefined,
      sectionTitle: stepNow?.title,
      values: draft.values,
      onFocus: (id) => handlers.current.focus(id),
      onReview: (summary) => handlers.current.review(summary),
    });
  }, [draft, stepNow]);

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
    setValues({ [id]: next });
  }

  function setValues(patch: Record<string, FieldValue>) {
    const values = enrichValues({ ...draft!.values, ...patch }).values as SheetDraft["values"];
    setDraft({ ...draft!, values });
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
      setShowErrors(true);
      setError("");
      const first = still[0];
      pendingFocus.current = first.id;
      const index = steps.findIndex((s) => s.id === first.sectionId || (first.sectionId === "signage" && s.kind === "signage"));
      if (index >= 0) setStep(index);
      return;
    }
    setShowErrors(false);
    const who = (name: string, licence: string, saa: string) => {
      const n = sheet.values[name];
      if (n?.value) saveProfile({ id: n.staffId, name: n.value, licence: sheet.values[licence]?.value || "", saa: sheet.values[saa]?.value || "" });
    };
    if (sheet.values.installerName?.value) who("installerName", "installerLicence", "cecNumber");
    else if (sheet.values.techName?.value) who("techName", "techLicence", "techSaa");
    const form = getForm(sheet.templateId);
    const scanned = Object.values(sheet.values)
      .map((value) => value.source)
      .filter((src) => src?.kind === "photo" && src.attachmentId)
      .map((src) => ({ label: src!.plateSlot ? `${src!.plateSlot[0].toUpperCase()}${src!.plateSlot.slice(1)} data plate` : "Data plate", caption: src!.label, attachmentId: src!.attachmentId }))
      .filter((photo, i, list) => list.findIndex((o) => o.attachmentId === photo.attachmentId) === i);
    type PlatePhoto = { label: string; caption?: string; dataUrl?: string; attachmentId?: string };
    const platePhotos: PlatePhoto[] | undefined =
      form?.pdf === "report" || form?.pdf === "warranty"
        ? (((draftPlates) => (draftPlates.length ? draftPlates : scanned))([...Object.entries(sheet.plates || {}).flatMap(([slot, state]) =>
            (state.photos || [])
              .filter((photo) => photo.dataUrl?.startsWith("data:image/") || photo.attachmentId)
              .slice(0, 2)
              .map((photo) => ({
                label: `${slot[0].toUpperCase()}${slot.slice(1)} data plate`,
                caption: photo.name,
                ...(photo.dataUrl?.startsWith("data:image/") ? { dataUrl: photo.dataUrl } : { attachmentId: photo.attachmentId }),
              })),
          ), ]) as PlatePhoto[]).filter((photo, i, list) => !photo.attachmentId || list.findIndex((o) => o.attachmentId === photo.attachmentId) === i).slice(0, 6)
        : undefined;
    const body = {
      templateId: sheet.templateId,
      values: sheet.values,
      signage: sheet.signage,
      aiReview: sheet.aiReview,
      includeAiReview: sheet.includeAiReview,
      ...(platePhotos ? { platePhotos } : {}),
    };
    const pendingKey = pendingKeyFor(sheet.jobId, sheet.templateId);
    const doneUrl = (queued: boolean) =>
      `/jobs/${sheet.jobId}/done?${queued ? "queued=1&" : ""}${isFormTemplate(sheet.templateId) ? `t=${sheet.templateId}` : ""}`.replace(/[?&]$/, "");
    setBusy(true);
    setError("");
    await kvSet(pendingKey, body);
    if (!navigator.onLine) {
      await enqueueUpload({
        id: `${Date.now()}`,
        jobId: sheet.jobId,
        filename: "queued.pdf",
        body,
        createdAt: new Date().toISOString(),
      });
      router.push(doneUrl(true));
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
      await kvSet(pendingKey, null);
      await rememberCompleted(sheet.jobId, sheet.templateId, sheet.values);
      router.push(doneUrl(false));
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
      router.push(doneUrl(true));
    }
  }

  const messages = showErrors ? issuesById(issues) : {};
  const progress = requiredProgress(draft);
  const visibleIssues = showErrors ? blocked : [];

  function jumpToIssue(id: string, sectionId: string) {
    const index = steps.findIndex((item) => item.id === sectionId || (sectionId === "signage" && item.kind === "signage"));
    pendingFocus.current = id;
    if (index >= 0 && index !== step) {
      setStep(index);
      return;
    }
    const el = document.getElementById(`field-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
    pendingFocus.current = null;
  }

  handlers.current = {
    focus: (id) => {
      const flat = flattenFields(draft.templateId, draft.values).find((item) => item.id === id);
      jumpToIssue(id, flat?.section.id || current.id);
      setShowErrors(true);
    },
    review: (summary) => setDraft((d) => (d ? { ...d, aiReview: summary } : d)),
  };

  function sectionErrorCount(sectionId: string, kind: "section" | "signage") {
    return visibleIssues.filter((issue) => issue.sectionId === sectionId || (kind === "signage" && issue.sectionId === "signage" && sectionId === "signage")).length;
  }

  return (
    <>
      <Header back={`/jobs/${params.id}`} title={`STEP ${step + 1} OF ${steps.length}`} />
      <main className={`px-4 py-4 max-w-lg mx-auto ${visibleIssues.length ? "pb-72" : "pb-36"}`}>
        <p className="text-sm font-bold" data-testid="form-name">
          {getForm(draft.templateId)?.groupName || "Sheet"}
          {getForm(draft.templateId)?.variant ? ` · ${getForm(draft.templateId)?.variant}` : ""}
        </p>
        <p className="text-xs font-bold text-muted">Draft saved on this phone</p>
        <p className="mt-1 text-sm font-bold" data-testid="required-progress">
          {progress.done}/{progress.total} required done
        </p>
        <div className="mt-2 h-2 bg-line">
          <div className="h-2 bg-sun" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
        </div>
        <label className="block mt-3 text-sm font-bold">
          Jump to
          <select
            data-testid="step-select"
            className={`mt-1 w-full tap border-2 bg-white px-2 ${showErrors && sectionErrorCount(current.id, current.kind) ? "border-alert" : "border-ink"}`}
            value={step}
            onChange={(e) => setStep(Number(e.target.value))}
            aria-invalid={showErrors && sectionErrorCount(current.id, current.kind) ? true : undefined}
          >
            {steps.map((item, index) => {
              const countForStep = visibleIssues.filter(
                (issue) => issue.sectionId === item.id || (item.kind === "signage" && issue.sectionId === "signage"),
              ).length;
              return (
                <option key={item.id} value={index}>
                  {index + 1}. {item.title}
                  {countForStep ? ` — ${countForStep} to fix` : ""}
                </option>
              );
            })}
          </select>
        </label>
        <h1 className="text-2xl font-bold mt-4 leading-tight flex items-center gap-2">
          <span>{current.title}</span>
          {showErrors && sectionErrorCount(current.id, current.kind) > 0 && (
            <span className="inline-flex min-w-7 justify-center rounded-full bg-alert px-2 text-sm text-white" data-testid="section-error-count">
              {sectionErrorCount(current.id, current.kind)}
            </span>
          )}
        </h1>
        {section?.mandatory && <p className="mt-1 text-xs font-bold bg-ink text-sun inline-block px-2 py-1">MANDATORY · {section.standard}</p>}
        {section?.summary && <p className="mt-2 text-sm">{section.summary}</p>}
        {section &&
          (getForm(draft.templateId)?.banners?.(draft.values, section.id) || []).map((b, i) => (
            <div
              key={`${b.title}-${i}`}
              data-testid="form-banner"
              className={`mt-3 border-l-4 px-3 py-2 text-sm ${b.tone === "ok" ? "border-ok bg-green-50" : b.tone === "danger" ? "border-danger bg-red-50 text-danger" : "border-amber-500 bg-amber-50"}`}
            >
              <p className="font-bold">{b.title}</p>
              {b.text !== b.title && <p className="mt-1 text-ink">{b.text}</p>}
            </div>
          ))}
        {scan.status === "reading" && <ScanBanner scan={scan} jobId={params.id} />}
        {!showErrors && blocked.length > 0 && (
          <p className="mt-3 text-sm font-bold">{progress.total - progress.done} required still to record or confirm.</p>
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
                    allValues={draft.values}
                    onChange={(next) => setValue(row.id, next)}
                    onSet={setValues}
                    error={messages[row.id]}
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
              Sticker photos are optional. If you add them, the check tells you what looks missing or wrong. With no photo, this step does not block saving.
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
                error={messages[`signage.${sectionDef.id}`]}
              />
            ))}
          </div>
        )}

        {error && <p className="mt-4 font-bold text-alert">{error}</p>}
        {visibleIssues.length > 0 && (
          <div
            role="alert"
            data-testid="error-banner"
            className="fixed inset-x-0 bottom-[4.5rem] z-30 max-h-48 overflow-y-auto border-t-4 border-alert bg-white px-4 py-3 shadow-card"
          >
            <p className="font-bold text-alert">
              {visibleIssues.length} item{visibleIssues.length === 1 ? "" : "s"} still needed
            </p>
            <ul className="mt-2 space-y-1">
              {visibleIssues.map((issue) => (
                <li key={`${issue.id}-${issue.kind}`}>
                  <button
                    type="button"
                    className="text-left text-sm font-bold text-alert underline"
                    onClick={() => jumpToIssue(issue.id, issue.sectionId)}
                  >
                    {issue.label}: {issue.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {current.id === "completion" && (
          <label className="mt-4 flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-6 w-6"
              checked={!!draft.includeAiReview}
              onChange={(event) => setDraft({ ...draft, includeAiReview: event.target.checked })}
            />
            <span>
              <span className="font-bold">Include AI review in the PDF</span>
              <span className="block text-sm text-muted">Optional. It does not change the recorded results.</span>
            </span>
          </label>
        )}
        {mode === "mock" && isFormTemplate(draft.templateId) && !sections.some((s) => s.id === "completion") && step === steps.length - 1 && (
          <button
            type="button"
            className="mt-4 tap w-full border-2 border-ink font-bold"
            data-testid="demo-fill"
            onClick={() => setDraft(applyFormDemoFill(draft, draft.values.signature?.value?.startsWith("data:") ? draft.values.signature.value : scribble(), staff[0]))}
          >
            {draft.templateId.startsWith("take5") ? "Mock only: fill a sample Take 5" : "Mock only: fill sample answers"}
          </button>
        )}
        {mode === "mock" && current.id === "completion" && (
          <button
            type="button"
            className="mt-4 tap w-full border-2 border-ink font-bold"
            data-testid="demo-fill"
            onClick={() => setDraft(applyDemoFill(draft, draft.values.signature?.value?.startsWith("data:") ? draft.values.signature.value : scribble(), staff[0]))}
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
