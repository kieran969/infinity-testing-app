"use client";

import { useEffect, useState } from "react";
import { linkMode } from "@/lib/client/doclinks";

type Doc = { url: string; title: string };

/** Open a document in the in-app viewer from code. */
export function openDoc(url: string, title = "Document"): void {
  window.dispatchEvent(new CustomEvent("ies-open-doc", { detail: { url, title } }));
}

/**
 * Catches every link tap in the app (capture phase) so documents never take over the standalone app window:
 * our own files open in a full-screen viewer with a big "✕ Back" bar; other websites open in iOS's own sheet (Done).
 */
export function DocViewer() {
  const [doc, setDoc] = useState<Doc | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("download") || a.dataset.docMode === "app" || a.dataset.nav === "top") return; // data-nav="top": normal same-window navigation
      const href = a.getAttribute("href") || "";
      const mode = linkMode(href, window.location.origin);
      if (mode === "viewer") {
        e.preventDefault();
        setDoc({ url: href, title: a.dataset.docTitle || a.textContent?.replace(/^\W+/, "").replace(/^Open\s+/i, "").trim().slice(0, 80) || "Document" });
      } else if (mode === "sheet") {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
    };
    const onOpen = (e: Event) => setDoc((e as CustomEvent<Doc>).detail);
    document.addEventListener("click", onClick, true);
    window.addEventListener("ies-open-doc", onOpen);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("ies-open-doc", onOpen);
    };
  }, []);

  // Back gesture / back button closes the viewer instead of leaving the job.
  useEffect(() => {
    if (!doc) return;
    history.pushState({ iesDoc: 1 }, "");
    const onPop = () => setDoc(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  function close() {
    if (history.state?.iesDoc) history.back();
    else setDoc(null);
  }

  // data: documents (e.g. a generated PDF) are shown via a blob: URL, which iOS frames reliably.
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!doc) return setSrc("");
    if (!/^data:/i.test(doc.url) || /^data:image\//i.test(doc.url)) return setSrc(doc.url);
    let url = "";
    fetch(doc.url)
      .then((r) => r.blob())
      .then((b) => setSrc((url = URL.createObjectURL(b))))
      .catch(() => setSrc(doc.url));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc]);

  if (!doc) return null;
  const isImage = /^data:image\//i.test(doc.url) || /\.(png|jpe?g|webp|gif)$/i.test(doc.url);
  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-ink" role="dialog" aria-modal="true" aria-label={doc.title} data-testid="doc-viewer">
      <div className="flex items-center gap-2 bg-sun text-ink px-2 pb-2" style={{ paddingTop: "max(env(safe-area-inset-top), 8px)" }}>
        <button type="button" onClick={close} className="tap min-h-12 px-4 bg-ink text-sun font-bold text-lg shrink-0" data-testid="doc-close" autoFocus>
          ✕ Close
        </button>
        <span className="font-bold text-sm truncate flex-1" data-testid="doc-title">{doc.title}</span>
      </div>
      <div className="flex-1 overflow-auto bg-white" style={{ WebkitOverflowScrolling: "touch", paddingBottom: "env(safe-area-inset-bottom)" }}>
        {isImage ? (
          <img src={doc.url} alt={doc.title} className="w-full" />
        ) : (
          src && <iframe src={src} title={doc.title} className="w-full h-full border-0 bg-white" data-testid="doc-frame" />
        )}
      </div>
    </div>
  );
}
