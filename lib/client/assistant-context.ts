"use client";

import { useSyncExternalStore } from "react";
import type { FieldValue } from "@/lib/sheets/types";

/** What the floating assistant knows about the current screen. Pages update it; the assistant on every screen reads it. */
export type AssistantContext = {
  jobId?: string;
  job?: { jobNumber?: string; address?: string; clientName?: string; description?: string };
  templateId?: string;
  sectionId?: string;
  sectionTitle?: string;
  values?: Record<string, FieldValue>;
  onFocus?: (id: string) => void;
  onReview?: (summary: string) => void;
};

let state: AssistantContext = {};
const listeners = new Set<() => void>();

export function setAssistantContext(next: AssistantContext, replace = false): void {
  state = replace ? next : { ...state, ...next };
  listeners.forEach((l) => l());
}

export function clearAssistantForm(): void {
  const { jobId, job } = state;
  setAssistantContext({ jobId, job }, true);
}

export function useAssistantContext(): AssistantContext {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}
