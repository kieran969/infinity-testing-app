import { blobToJpeg } from "./job-scan";

/** Shrinks a photo to a JPEG the AI can read. Decodes AVIF/HEIC where the browser can. */
export async function fileToDataUrl(file: Blob): Promise<string> {
  try {
    return await blobToJpeg(file, 1600, 0.72);
  } catch {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
}

export async function urlToDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Photo did not load.");
  return fileToDataUrl(await res.blob());
}
