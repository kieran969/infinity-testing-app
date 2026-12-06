"use client";

import { useRef } from "react";
import { compressPhoto } from "@/lib/client/image";
import type { RawPhoto } from "@/lib/client/stock";

/** One photo slot: opens the camera, compresses on the phone, shows a preview. */
export function PhotoSlot({ label, photo, onPhoto, testId, small = false }: { label: string; photo: RawPhoto | null; onPhoto: (p: RawPhoto | null) => void; testId?: string; small?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={small ? "w-16 shrink-0" : ""} data-testid={testId}>
      <button type="button" onClick={() => ref.current?.click()} className={`w-full ${small ? "h-16" : "aspect-[4/3]"} border-2 border-dashed border-ink bg-white grid place-items-center overflow-hidden`}>
        {photo ? <img src={`data:${photo.mime};base64,${photo.base64}`} alt={label} className="w-full h-full object-cover" /> : <span className="text-sm font-bold text-center px-1">📷 {label}</span>}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) onPhoto(await compressPhoto(f, 1280, 0.6));
          e.target.value = "";
        }}
      />
    </div>
  );
}
