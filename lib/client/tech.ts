"use client";

import { useCallback, useEffect, useState } from "react";
import { kvGet, kvSet } from "./db";
import { useOutbox } from "./outbox";
import type { OutboxItem } from "@/lib/tech/outbox-logic";
import type { TechFeature, TechMode } from "@/lib/tech/types";

export type OpenCheckin = { activityUuid?: string; clientId: string; jobUuid: string; jobNumber: string; startAt: string; pending?: boolean; fromServiceM8?: boolean };
export type TechState = {
  modes: Record<TechFeature, TechMode>;
  linked: boolean;
  linkError: string;
  actor: { id: string; name: string } | null;
  job: { uuid: string; jobNumber: string; status: string; workDone: string; lat: number | null; lng: number | null; address: string };
  open: OpenCheckin[];
  /** Open ServiceM8 check-ins on jobs not switched on for the app (shown, never touched). */
  elsewhere?: { jobUuid: string; jobNumber: string; startAt: string }[];
  /** Whether ServiceM8 SMS can really send (OAuth publish_sms); otherwise on-my-way is a dry run. */
  sms?: { canSend: boolean };
  history: { startAt: string; endAt: string | null; closedBy: string | null }[];
  materials: { name: string; qty: string }[];
};

export const canUse = (s: TechState | null, f: TechFeature) => !!s && s.linked && (s.modes[f] === "live" || s.modes[f] === "mock");

/** Job tech state (switches, my open check-in), cached for offline. */
export function useTechState(jobUuid: string): { state: TechState | null; error: string; reload: () => void } {
  const [state, setState] = useState<TechState | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    fetch(`/api/tech?op=state&job=${encodeURIComponent(jobUuid)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "Could not load.");
        setState(d as TechState);
        await kvSet(`tech-state:${jobUuid}`, d);
      })
      .catch(async (e) => {
        const saved = await kvGet<TechState>(`tech-state:${jobUuid}`);
        if (saved) setState(saved);
        else setError((e as Error).message);
      });
  }, [jobUuid]);
  useEffect(() => load(), [load]);
  return { state, error, reload: load };
}

/** Where I'm checked in, after applying check-ins/outs still waiting in the outbox. */
export function effectiveOpen(serverOpen: OpenCheckin[], items: OutboxItem[]): OpenCheckin[] {
  let open = [...serverOpen];
  for (const i of [...items].sort((a, b) => a.seq - b.seq)) {
    if (i.kind === "checkin") open = [{ clientId: i.clientId, jobUuid: i.jobUuid, jobNumber: i.jobNumber, startAt: String(i.body.at || i.at), pending: true }];
    if (i.kind === "checkout" || i.kind === "complete") open = open.filter((o) => o.jobUuid !== i.jobUuid);
  }
  return open;
}

export function useMyOpen(state: TechState | null): OpenCheckin[] {
  const { items } = useOutbox();
  return effectiveOpen(state?.open || [], items.filter((i) => i.state !== "failed"));
}

/** Cached list (catalogue / staff) for offline use. */
export async function cachedList<T>(op: "catalogue" | "staff"): Promise<T[]> {
  try {
    const r = await fetch(`/api/tech?op=${op}`);
    if (r.ok) {
      const d = await r.json();
      const list = (op === "catalogue" ? d.items : d.staff) as T[];
      await kvSet(`tech-${op}`, list);
      return list;
    }
  } catch {
    /* offline */
  }
  return (await kvGet<T[]>(`tech-${op}`)) || [];
}

export const perthHm = (iso: string) => new Date(iso).toLocaleTimeString("en-AU", { timeZone: "Australia/Perth", hour: "numeric", minute: "2-digit" });
export const perthDayHm = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Perth", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
