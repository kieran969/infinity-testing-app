"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RawPhoto } from "@/lib/client/stock";

/**
 * Mark new panel positions on the layout image or a roof photo: tap to drop a panel (tap it again to rotate),
 * "Remove" marks a panel position that goes, "Draw" for freehand notes. Exports one JPEG with the marks burnt in.
 */
type Mark = { kind: "panel" | "remove"; x: number; y: number; rot: boolean; n: number } | { kind: "line"; pts: { x: number; y: number }[] };
type Tool = "panel" | "remove" | "draw";

export function MarkupCanvas({ src, onExport, testId = "markup" }: { src: string; onExport: (p: RawPhoto, marks: number) => void; testId?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [tool, setTool] = useState<Tool>("panel");
  const [size, setSize] = useState(6);
  const [error, setError] = useState("");
  const live = useRef<{ x: number; y: number }[] | null>(null);

  const draw = useCallback(() => {
    const c = ref.current;
    const i = img.current;
    if (!c || !i) return;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(i, 0, 0, c.width, c.height);
    const unit = c.width / 100;
    const pw = size * unit;
    const ph = pw * 1.7;
    for (const m of [...marks, ...(live.current ? [{ kind: "line" as const, pts: live.current }] : [])]) {
      if (m.kind === "line") {
        ctx.strokeStyle = "#ff1a1a";
        ctx.lineWidth = Math.max(3, unit * 0.6);
        ctx.lineCap = "round";
        ctx.beginPath();
        m.pts.forEach((p, k) => (k ? ctx.lineTo(p.x * c.width, p.y * c.height) : ctx.moveTo(p.x * c.width, p.y * c.height)));
        ctx.stroke();
        continue;
      }
      const w = m.rot ? ph : pw;
      const h = m.rot ? pw : ph;
      const x = m.x * c.width - w / 2;
      const y = m.y * c.height - h / 2;
      if (m.kind === "panel") {
        ctx.fillStyle = "rgba(248,195,33,0.55)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#111";
        ctx.lineWidth = Math.max(2, unit * 0.35);
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = "#111";
        ctx.font = `bold ${Math.max(12, unit * 2.6)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(m.n), m.x * c.width, m.y * c.height);
      } else {
        ctx.strokeStyle = "#ff1a1a";
        ctx.lineWidth = Math.max(3, unit * 0.6);
        ctx.strokeRect(x, y, w, h);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + w, y + h);
        ctx.moveTo(x + w, y);
        ctx.lineTo(x, y + h);
        ctx.stroke();
      }
    }
  }, [marks, size]);

  useEffect(() => {
    setError("");
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => {
      img.current = i;
      const c = ref.current!;
      const scale = Math.min(1, 1600 / Math.max(i.naturalWidth, i.naturalHeight));
      c.width = Math.round(i.naturalWidth * scale);
      c.height = Math.round(i.naturalHeight * scale);
      draw();
    };
    i.onerror = () => setError("Couldn't open that image. Take a roof photo instead.");
    i.src = src;
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(draw, [draw]);

  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const panels = marks.filter((m) => m.kind === "panel").length;

  return (
    <div data-testid={testId}>
      <div className="grid grid-cols-4 gap-1 mb-2">
        {(["panel", "remove", "draw"] as Tool[]).map((t) => (
          <button key={t} type="button" data-testid={`tool-${t}`} onClick={() => setTool(t)} className={`tap text-sm font-bold border-2 border-ink ${tool === t ? "bg-ink text-sun" : "bg-white"}`}>
            {t === "panel" ? "▭ Panel" : t === "remove" ? "✕ Remove" : "✎ Draw"}
          </button>
        ))}
        <button type="button" onClick={() => setMarks(marks.slice(0, -1))} className="tap text-sm font-bold border-2 border-ink bg-white" disabled={!marks.length}>↶ Undo</button>
      </div>
      <canvas
        ref={ref}
        className="w-full border-2 border-ink touch-none bg-surface"
        onPointerDown={(e) => {
          const p = at(e);
          if (tool === "draw") {
            live.current = [p];
            (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
            return;
          }
          const hit = marks.findIndex((m) => m.kind !== "line" && Math.abs(m.x - p.x) < size / 200 + 0.01 && Math.abs(m.y - p.y) < size / 120 + 0.01);
          if (hit >= 0) {
            const next = [...marks];
            const m = next[hit] as Extract<Mark, { kind: "panel" | "remove" }>;
            next[hit] = { ...m, rot: !m.rot };
            setMarks(next);
            return;
          }
          setMarks([...marks, { kind: tool === "remove" ? "remove" : "panel", x: p.x, y: p.y, rot: false, n: tool === "remove" ? 0 : panels + 1 }]);
        }}
        onPointerMove={(e) => {
          if (!live.current) return;
          live.current.push(at(e));
          draw();
        }}
        onPointerUp={() => {
          if (!live.current) return;
          const pts = live.current;
          live.current = null;
          if (pts.length > 1) setMarks([...marks, { kind: "line", pts }]);
        }}
      />
      {error && <p className="text-danger text-sm font-bold mt-1">{error}</p>}
      <label className="flex items-center gap-2 text-xs mt-2">
        Panel size
        <input type="range" min={3} max={14} value={size} onChange={(e) => setSize(Number(e.target.value))} className="flex-1" />
      </label>
      <p className="text-xs text-muted mt-1">Tap to place a panel (tap it again to turn it). ✕ marks a position that goes. {panels} new position(s).</p>
      <button
        type="button"
        data-testid="markup-done"
        className="mt-2 tap w-full bg-ink text-sun font-bold"
        disabled={!marks.length}
        onClick={() => {
          const data = ref.current!.toDataURL("image/jpeg", 0.8);
          onExport({ mime: "image/jpeg", base64: data.slice(data.indexOf(",") + 1) }, marks.length);
        }}
      >
        Use this marked-up layout
      </button>
    </div>
  );
}
