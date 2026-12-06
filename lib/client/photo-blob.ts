"use client";

/** Shrink a photo on the phone before it's queued: JPEG, longest side 1600 px (1280 if still big), as a Blob. */
export async function compressToBlob(file: File, maxPx = 1600, quality = 0.72): Promise<Blob> {
  if (!file.type.startsWith("image/") || /gif|svg/.test(file.type)) return file;
  let src: ImageBitmap | HTMLImageElement;
  let url = "";
  try {
    src = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  } catch {
    url = URL.createObjectURL(file);
    src = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not read the photo."));
      i.src = url;
    });
  }
  try {
    const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
    const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
    const draw = async (px: number) => {
      const scale = Math.min(1, px / Math.max(w0, h0));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w0 * scale));
      c.height = Math.max(1, Math.round(h0 * scale));
      c.getContext("2d")!.drawImage(src as CanvasImageSource, 0, 0, c.width, c.height);
      return new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not compress the photo."))), "image/jpeg", quality));
    };
    let out = await draw(maxPx);
    if (out.size > 600 * 1024) out = await draw(1280);
    return out.size < file.size || !/jpe?g/.test(file.type) ? out : file;
  } finally {
    if (url) URL.revokeObjectURL(url);
    if ("close" in src) (src as ImageBitmap).close();
  }
}

/** Best-effort GPS fix (5 s), null if refused or slow. */
export function quickFix(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 5000);
    navigator.geolocation.getCurrentPosition(
      (p) => (clearTimeout(t), resolve({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 })),
      () => (clearTimeout(t), resolve(null)),
      { maximumAge: 120_000, timeout: 5000, enableHighAccuracy: false },
    );
  });
}
