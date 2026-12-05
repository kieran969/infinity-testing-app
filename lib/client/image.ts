"use client";

/** Shrink a photo to a JPEG (longest side maxPx) and return base64 without the data: prefix. */
export async function compressPhoto(file: File, maxPx = 1600, quality = 0.72): Promise<{ mime: string; base64: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not read the photo."));
      i.src = url;
    });
    const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", quality);
    return { mime: "image/jpeg", base64: data.slice(data.indexOf(",") + 1) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
