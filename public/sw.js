/* Infinity commissioning app shell. Drafts live in IndexedDB, not here. */
const CACHE = "infinity-shell-v29";
/* Offline data for no-signal sites: job briefs, attachments, handbook, guides, stock. Kept across deploys, per device, cleared on sign-out. */
const DATA = "infinity-data-v1";
const PRECACHE = [
  "/",
  "/offline.html",
  "/manifest.webmanifest",
  "/brand/logo.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting(); // take over straight away, even if precaching a file fails
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== DATA).map((key) => caches.delete(key))))
      // On every update drop the saved "My jobs" list: the rule may have changed (scheduled-to-me only, no past days).
      // The app re-fetches it next time there is signal; offline briefs/photos stay.
      .then(() => caches.open(DATA))
      .then((data) => data.keys().then((reqs) => Promise.all(reqs.filter((r) => /[?&]op=my-jobs\b/.test(r.url)).map((r) => data.delete(r)))))
      .catch(() => undefined)
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    if (offlineApi(url)) event.respondWith(dataFirst(req));
    return;
  }

  const immutable =
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/samples/");

  event.respondWith(immutable ? cacheFirst(req) : networkFirst(req));
});

/* Read-only API GETs that should still answer with the last copy when there's no signal. */
const SITE_OPS = /^(brief|my-jobs|var-items|content|job|home|threads|thread|variation|awaiting)$/;
function offlineApi(url) {
  const p = url.pathname;
  if (p === "/api/site") return SITE_OPS.test(url.searchParams.get("op") || "");
  if (p === "/api/stock") return (url.searchParams.get("op") || "me") === "me";
  if (p === "/api/tech") return /^(state|mine|catalogue|staff)$/.test(url.searchParams.get("op") || "");
  return (
    p === "/api/me" ||
    p === "/api/staff" ||
    p === "/api/handbook" ||
    /^\/api\/handbook\/(?!search|pdf)[a-z0-9-]+$/.test(p) ||
    /^\/api\/jobs\/[^/]+$/.test(p) ||
    /^\/api\/jobs\/[^/]+\/attachment\/[^/]+$/.test(p) ||
    /^\/api\/stock\/photo\/[^/]+$/.test(p) ||
    /^\/api\/site\/pylon-image\/[^/]+$/.test(p)
  );
}

async function dataFirst(req) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    else if (res.status === 401 || res.status === 403) cache.delete(req);
    return res;
  } catch (error) {
    const cached = await cache.match(req);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("X-Offline-Copy", "1");
      return new Response(cached.body, { status: cached.status, headers });
    }
    return new Response(JSON.stringify({ error: "No signal, and this wasn't saved for offline yet.", offline: true }), { status: 503, headers: { "Content-Type": "application/json", "X-Offline-Copy": "0" } });
  }
}

async function cacheFirst(req) {
  const cached = await caches.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res.ok) {
    const cache = await caches.open(CACHE);
    cache.put(req, res.clone());
  }
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok && req.method === "GET") cache.put(req, res.clone());
    return res;
  } catch (error) {
    const cached = await caches.match(req);
    if (cached) return cached;
    if (req.mode === "navigate") {
      const offline = await caches.match("/offline.html");
      if (offline) return offline;
    }
    throw error;
  }
}

/* Timesheet reminders and leave decisions (Web Push). Payload: { title, body, url, tag }. */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Infinity App", {
      body: data.body || "",
      tag: data.tag || undefined,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: data.url || "/time" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/time", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          return client.navigate(url).then((c) => (c || client).focus());
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
