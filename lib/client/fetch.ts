"use client";

/** fetch JSON; a 401 sends the person to sign in and come back here. */
export async function api<T = Record<string, unknown>>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T & { error?: string; issues?: Record<string, string> } }> {
  const res = await fetch(url, init);
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = `/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; issues?: Record<string, string> };
  return { ok: res.ok, status: res.status, data };
}

export const postJson = (url: string, body: unknown, method = "POST") => api(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
