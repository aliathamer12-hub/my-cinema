// Offline support. App files: always ask the server first (bypassing the browser cache) so updates show at once.
// Encrypted posters: cache-first (they never change for the same file name).
const V = "cl-v7";
const SHELL = ["./", "index.html", "style.css?v=7", "app.js?v=7", "manifest.json", "icons/icon-192.png"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))));
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const put = res => { if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(e.request, c)); } return res; };
  if (u.pathname.includes("/posters/") || u.pathname.includes("/icons/")) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(put)));
  } else {
    e.respondWith(fetch(e.request, { cache: "no-cache" }).then(put).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
