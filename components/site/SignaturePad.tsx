"use client";

import { useEffect, useRef, useState } from "react";
import type { RawPhoto } from "@/lib/client/stock";

/** Finger signature on a white box. onChange gets a PNG (base64) or null when cleared. */
export function SignaturePad({ onChange, testId = "signature-pad" }: { onChange: (p: RawPhoto | null) => void; testId?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current!;
    const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const emit = () => {
    const data = ref.current!.toDataURL("image/png");
    onChange({ mime: "image/png", base64: data.slice(data.indexOf(",") + 1) });
  };

  return (
    <div>
      <canvas
        ref={ref}
        data-testid={testId}
        className="w-full h-40 bg-white border-2 border-ink touch-none"
        onPointerDown={(e) => {
          drawing.current = true;
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          const ctx = ref.current!.getContext("2d")!;
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + 0.1, p.y + 0.1);
          ctx.stroke();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = ref.current!.getContext("2d")!;
          const p = pos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          setEmpty(false);
          emit();
        }}
      />
      <div className="flex justify-between text-xs mt-1">
        <span className="text-muted">{empty ? "Sign with your finger" : "Signed"}</span>
        <button
          type="button"
          className="underline font-bold"
          onClick={() => {
            const c = ref.current!;
            const ctx = c.getContext("2d")!;
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.restore();
            setEmpty(true);
            onChange(null);
          }}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
