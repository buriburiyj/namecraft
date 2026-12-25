/* NameCraft service worker — app-shell offline cache */
const CACHE = "yjun-namecraft-v3";
const SHELL = [
  "/",
  "/index.html",
  "/assets/styles.css",
  "/assets/i18n.js",
  "/assets/app.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    // cache:"reload" bypasses the browser HTTP cache so a version bump always pulls fresh assets
    caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  /* admin console + VIP links (?vip= / vip_msg) are never cached or rewritten */
  if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) return;
  if (url.searchParams.has("vip") || url.searchParams.has("vip_msg")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        /* VIP-clean documents are served with Cache-Control: private, no-store — never overwrite the guest shell */
        const cc = (res.headers.get("Cache-Control") || "").toLowerCase();
        if (res.ok && cc.indexOf("no-store") === -1 && cc.indexOf("private") === -1) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/index.html", copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match("/index.html").then((r) => r || caches.match("/")))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
