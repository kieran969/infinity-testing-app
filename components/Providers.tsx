"use client";

import { useEffect } from "react";
import { kvGet, kvSet, readQueue, writeQueue, type QueueItem } from "@/lib/client/db";
import { GlobalAssistant } from "@/components/GlobalAssistant";
import { InstallHint } from "./InstallHint";
import { PushPrompt } from "./PushPrompt";
import { flushTimeQueue } from "@/lib/client/time";
import { flushStockQueue } from "@/lib/client/stock";
import { flushSiteQueue } from "@/lib/client/site";
import { OfflineBar } from "@/components/site/OfflineBar";
import { DocViewer } from "@/components/DocViewer";
import { usePathname } from "next/navigation";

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
  const pathname = usePathname();
  // The customer approve page is public: no staff widgets, queues or prompts there.
  const isPublic = !!pathname && pathname.startsWith("/approve/");
  useEffect(() => {
    if (isPublic) return;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    flushQueue();
    flushTimeQueue().catch(() => undefined);
    flushStockQueue().catch(() => undefined);
    flushSiteQueue().catch(() => undefined);
    const onOnline = () => {
      flushQueue();
      flushTimeQueue().catch(() => undefined);
      flushStockQueue().catch(() => undefined);
      flushSiteQueue().catch(() => undefined);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [isPublic]);

  if (isPublic) return <>{children}</>;
  return (
    <>
      <OfflineBar />
      <InstallHint />
      <PushPrompt />
      {children}
      <GlobalAssistant />
      <DocViewer />
    </>
  );
}

export async function queuedCount(): Promise<number> {
  const queue = (await kvGet<QueueItem[]>("upload-queue")) || [];
  return queue.length;
}
