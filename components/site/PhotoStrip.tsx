"use client";

import { useRef } from "react";
import { compressPhoto } from "@/lib/client/image";
import type { RawPhoto } from "@/lib/client/stock";

/** Several photos: camera or library, compressed on the phone, removable. */
export function PhotoStrip({ photos, onChange, max = 6, testId = "photos", small = false }: { photos: RawPhoto[]; onChange: (p: RawPhoto[]) => void; max?: number; testId?: string; small?: boolean }) {
  const box = small ? "h-12 w-12" : "h-20 w-20";
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex gap-2 overflow-x-auto" data-testid={testId}>
      {photos.map((p, i) => (
        <button key={i} type="button" onClick={() => onChange(photos.filter((_, k) => k !== i))} className={`relative ${box} shrink-0 border-2 border-ink`} aria-label="Remove photo">
          <img src={`data:${p.mime};base64,${p.base64}`} alt="" className="h-full w-full object-cover" />
          <span className="absolute top-0 right-0 bg-ink text-white text-xs px-1">✕</span>
        </button>
      ))}
      {photos.length < max && (
        <button type="button" onClick={() => ref.current?.click()} className={`${box} shrink-0 border-2 border-dashed border-ink bg-white text-sm font-bold`} data-testid={`${testId}-add`} aria-label="Add photo">
          {small ? "📷" : "📷 Add"}
        </button>
      )}
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = [...(e.target.files || [])].slice(0, max - photos.length);
          const next = [...photos];
          for (const f of files) next.push(await compressPhoto(f, 1280, 0.62));
          onChange(next);
          e.target.value = "";
        }}
      />
    </div>
  );
}
