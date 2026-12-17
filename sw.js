// Offline support: app shell cached; library.json network-first; posters cache-first.
const V = "cl-v5";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.json", "icons/icon-192.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const cacheFirst = u.pathname.includes("/posters/") || u.pathname.includes("/icons/");
  e.respondWith(cacheFirst
    ? caches.match(e.request).then(r => r || fetch(e.request).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(e.request, c)); return res; }))
    : fetch(e.request).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(e.request, c)); return res; })
        .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
