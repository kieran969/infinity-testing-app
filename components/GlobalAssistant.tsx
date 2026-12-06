"use client";

import { usePathname } from "next/navigation";
import { AssistantChat } from "@/components/AssistantChat";
import { useAssistantContext } from "@/lib/client/assistant-context";

/** Floating AI button on every signed-in screen, aware of the current job, form and equipment. */
export function GlobalAssistant() {
  const pathname = usePathname();
  const ctx = useAssistantContext();
  if (!pathname || pathname === "/" || pathname === "/stock/count") return null;
  const onJob = ctx.jobId && pathname.startsWith(`/jobs/${ctx.jobId}`);
  const onForm = onJob && pathname.includes("/sheet");
  return (
    <AssistantChat
      templateId={onForm ? ctx.templateId : undefined}
      sectionId={onForm ? ctx.sectionId : undefined}
      sectionTitle={onForm ? ctx.sectionTitle : undefined}
      values={onForm ? ctx.values || {} : {}}
      job={onJob ? ctx.job : undefined}
      jobId={onJob ? ctx.jobId : undefined}
      onFocus={(id) => ctx.onFocus?.(id)}
      onReview={(summary) => ctx.onReview?.(summary)}
    />
  );
}
