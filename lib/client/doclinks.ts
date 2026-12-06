/**
 * How a tapped link should open so it never takes over the home-screen (standalone) app window:
 * - "viewer": our own files (attachments, PDFs, data:/blob: documents) open in the in-app viewer with a Close bar.
 * - "sheet":  other websites (Pylon, maps, datasheets) open with target=_blank so iOS shows its own sheet with Done.
 *             (Pylon sends X-Frame-Options: SAMEORIGIN, so it can't be framed.)
 * - "app":    app pages and tel:/mailto:/sms: links behave normally.
 */
export type LinkMode = "viewer" | "sheet" | "app";

export function linkMode(href: string, origin: string): LinkMode {
  const h = String(href || "").trim();
  if (!h || h.startsWith("#") || /^(tel|mailto|sms|javascript):/i.test(h)) return "app";
  if (/^(data|blob):/i.test(h)) return "viewer";
  let u: URL;
  try {
    u = new URL(h, origin);
  } catch {
    return "app";
  }
  if (!/^https?:$/.test(u.protocol)) return "app";
  if (u.origin !== origin) return "sheet";
  // Same origin: files come from /api/ (attachments, PDFs, images) or have a document extension.
  if (u.pathname.startsWith("/api/") || /\.(pdf|png|jpe?g|webp|gif|heic|txt|csv|json)$/i.test(u.pathname)) return "viewer";
  return "app";
}
