"use client";

import { useEffect } from "react";
import { kvGet, kvSet, readQueue, writeQueue, type QueueItem } from "@/lib/client/db";
import { GlobalAssistant } from "@/components/GlobalAssistant";
import { InstallHint } from "./InstallHint";
import { PushPrompt } from "./PushPrompt";
import { flushTimeQueue } from "@/lib/client/time";
import { flushStockQueue } from "@/lib/client/stock";

async function flushQueue() {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const queue = await readQueue();
  if (!queue.length) return;
  const remain: QueueItem[] = [];
  for (const item of queue) {
    try {
      const res = await fetch(`/api/jobs/${item.jobId}/finalise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item.body),
      });
      if (!res.ok) throw new Error("upload");
      const data = await res.json();
      await kvSet("last-result", { ...data, jobId: item.jobId });
    } catch {
      remain.push(item);
    }
  }
  await writeQueue(remain);
  if (remain.length !== queue.length) {
    await kvSet("queue-flushed-at", Date.now());
  }
}

export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    flushQueue();
    flushTimeQueue().catch(() => undefined);
    flushStockQueue().catch(() => undefined);
    const onOnline = () => {
      flushQueue();
      flushTimeQueue().catch(() => undefined);
      flushStockQueue().catch(() => undefined);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return (
    <>
      <InstallHint />
      <PushPrompt />
      {children}
      <GlobalAssistant />
    </>
  );
}

export async function queuedCount(): Promise<number> {
  const queue = (await kvGet<QueueItem[]>("upload-queue")) || [];
  return queue.length;
}
