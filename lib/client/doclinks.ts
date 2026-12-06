/**
 * How a tapped link should open so it never takes over the home-screen (standalone) app window:
 * - "viewer": our own files (attachments, PDFs, data:/blob: documents) open in the in-app viewer with a Close bar.
 * - "sheet":  other websites (Pylon, maps, datasheets) open with target=_blank so iOS shows its own sheet with Done.
 *             (Pylon sends X-Frame-Options: SAMEORIGIN, so it can't be framed.)
 * - "app":    everything else is a normal top-level navigation in the same window: app pages, /admin, OAuth
 *             (/api/sm8/oauth/*, which must redirect and keep the session cookie), CSV downloads, tel:/mailto:/sms:.
 * Only KNOWN document routes go to the viewer; a link marked data-nav="top" never does.
 */
export type LinkMode = "viewer" | "sheet" | "app";

/** Same-origin routes that return a document (PDF / image) and are safe to show in the in-app viewer. */
const DOC_ROUTES = [
  /^\/api\/jobs\/[^/]+\/attachment\/[^/]+$/,
  /^\/api\/site\/pylon-image\/[^/]+$/,
  /^\/api\/site\/variation\/[^/]+\/pdf$/,
  /^\/api\/stock\/photo\/[^/]+$/,
  /^\/api\/admin\/leave\/[^/]+\/certificate$/,
  /^\/api\/handbook\/pdf$/,
];
const DOC_EXT = /\.(pdf|png|jpe?g|webp|gif|heic)$/i;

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
  const p = u.pathname;
  if (p.startsWith("/api/sm8/oauth/") || p.startsWith("/api/auth")) return "app";
  if (DOC_ROUTES.some((r) => r.test(p))) return "viewer";
  if (p === "/api/admin/stock/file" && /pdf|labels/i.test(u.searchParams.get("kind") || "")) return "viewer";
  if (!p.startsWith("/api/") && DOC_EXT.test(p)) return "viewer";
  return "app";
}
