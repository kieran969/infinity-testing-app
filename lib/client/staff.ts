"use client";

import { useEffect, useSyncExternalStore } from "react";
import { parseRoster, type StaffMember } from "@/lib/staff";

const CACHE_KEY = "ies-staff";
const PROFILE_KEY = "ies-tech";

/** The electrician last picked on this phone. Used as the default on the next form. */
export type TechProfile = { id?: string; name?: string; licence?: string; saa?: string };

let roster: StaffMember[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const EMPTY: StaffMember[] = [];

function readCache(): StaffMember[] {
  try {
    return parseRoster(localStorage.getItem(CACHE_KEY) || "[]");
  } catch {
    return [];
  }
}

/** Fetch the roster once per page load; keep the last good copy on the phone for offline use. */
export function loadStaff(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (roster === null) roster = readCache();
  if (!loading) {
    loading = fetch("/api/staff", { cache: "no-store", credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { staff?: unknown };
        const next = parseRoster(body.staff);
        if (!next.length) return;
        roster = next;
        localStorage.setItem(CACHE_KEY, JSON.stringify(next));
        listeners.forEach((l) => l());
      })
      .catch(() => undefined)
      .finally(() => {
        // Allow a retry on the next screen if this one was offline.
        setTimeout(() => (loading = null), 30_000);
      });
  }
  return loading;
}

export function useStaff(): StaffMember[] {
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => roster ?? EMPTY,
    () => EMPTY,
  );
  useEffect(() => {
    if (roster === null) {
      roster = readCache();
      listeners.forEach((l) => l());
    }
    void loadStaff();
  }, []);
  return list;
}

export function readProfile(): TechProfile {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}") as TechProfile;
  } catch {
    return {};
  }
}

export function saveProfile(profile: TechProfile): void {
  if (!profile.name) return;
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
}

/** Forget the cached roster, for sign out. */
export function clearStaffCache(): void {
  localStorage.removeItem(CACHE_KEY);
  roster = [];
  listeners.forEach((l) => l());
}
